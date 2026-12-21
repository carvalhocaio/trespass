import { createDb } from "@trespass/db";
import { finding, scan } from "@trespass/db/schema/app";
import type { PackageManifest, TreeEntry } from "@trespass/github";
import {
  createOctokit,
  detectManifestType,
  downloadRepoArchive,
  GitHubApiError,
  getFileContent,
  getFileTree,
  getPackageManifests,
} from "@trespass/github";
import {
  type ArchiveFile,
  ArchiveLimitError,
  type ExtractTarResult,
} from "@trespass/github/tar";
import { scanFileForAiSecurity } from "@trespass/scanner/ai-security";
import { auditDependencies } from "@trespass/scanner/deps";
import { isSkippedPath, shouldScanFile } from "@trespass/scanner/file-filter";
import { computeFindingFingerprint } from "@trespass/scanner/fingerprint";
import { extractDependenciesFromManifests } from "@trespass/scanner/lockfiles";
import {
  DEFAULT_REPO_CONFIG,
  extractInlineIgnore,
  isRepoConfigFile,
  isSuppressedByInline,
  meetsMinSeverity,
  parseRepoConfig,
  type RepoScanConfig,
  shouldIgnorePath,
} from "@trespass/scanner/repo-config";
import { scanFileForPatterns } from "@trespass/scanner/sast";
import { scanFileForSecrets } from "@trespass/scanner/secrets";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";

import { logger } from "../../lib/logger";
import { toRedactedMessage } from "../../lib/redact";
import { emitScanUpdate } from "./events";
import type { LlmConfig, StaticFindingContext } from "./llm-reviewer";
import { reviewFileWithLlm } from "./llm-reviewer";

function shouldExtractFromArchive(path: string): boolean {
  if (isRepoConfigFile(path)) {
    return true;
  }
  if (isSkippedPath(path)) {
    return false;
  }
  return shouldScanFile(path) || detectManifestType(path) !== null;
}

const LLM_PRIORITY_PATTERNS = [
  /auth/i,
  /secret/i,
  /token/i,
  /password/i,
  /credential/i,
  /api/i,
  /middleware/i,
  /llm/i,
  /prompt/i,
  /openai/i,
  /anthropic/i,
  /mcp/i,
  /agent/i,
];

function isLlmPriorityFile(path: string): boolean {
  return LLM_PRIORITY_PATTERNS.some((p) => p.test(path));
}

interface FindingRow {
  category: "ai" | "dependency" | "llm" | "sast" | "secret";
  description: string;
  file: null | string;
  fingerprint: string;
  line: null | number;
  llmEnriched: boolean;
  remediation: string;
  repoId: string;
  ruleId: null | string;
  scanId: string;
  severity: "critical" | "high" | "info" | "low" | "medium";
  snippet: null | string;
  title: string;
  userId: string;
}

type Db = ReturnType<typeof createDb>;

type ProgressStatus = "done" | "error" | "running" | "warn";

interface ProgressStep {
  detail: null | string;
  key: string;
  label: string;
  status: ProgressStatus;
}

class ScanCancelledError extends Error {
  constructor() {
    super("Scan cancelled");
    this.name = "ScanCancelledError";
  }
}

async function checkCancelled(db: Db, scanId: string): Promise<void> {
  const [row] = await db
    .select({ status: scan.status })
    .from(scan)
    .where(eq(scan.id, scanId))
    .limit(1);
  if (row?.status === "cancelled") {
    throw new ScanCancelledError();
  }
}

async function pushProgress(
  db: Db,
  scanId: string,
  current: ProgressStep[],
  step: ProgressStep
): Promise<ProgressStep[]> {
  const next = [...current, step];
  await db.update(scan).set({ progress: next }).where(eq(scan.id, scanId));
  emitScanUpdate(scanId, { status: "running", progress: next });
  return next;
}

async function updateLastProgress(
  db: Db,
  scanId: string,
  current: ProgressStep[],
  patch: Partial<ProgressStep>
): Promise<ProgressStep[]> {
  const next = current.map((s, i) =>
    i === current.length - 1 ? { ...s, ...patch } : s
  );
  await db.update(scan).set({ progress: next }).where(eq(scan.id, scanId));
  emitScanUpdate(scanId, { status: "running", progress: next });
  return next;
}

const FINDING_BATCH_SIZE = 50;
const CANCEL_CHECK_INTERVAL = 25;

async function insertFindingsBatch(
  db: Db,
  rows: FindingRow[],
  chunkSize = FINDING_BATCH_SIZE
): Promise<void> {
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows
      .slice(i, i + chunkSize)
      .map((r) => ({ id: nanoid(), ...r }));
    await db.insert(finding).values(chunk);
  }
}

interface ScanInput {
  defaultBranch: string;
  llmConfig: LlmConfig | null;
  owner: string;
  pat: string;
  repoId: string;
  repoName: string;
  scanId: string;
  userId: string;
}

function isRuleAllowed(
  config: RepoScanConfig,
  severity: FindingRow["severity"],
  ruleId?: string | null
): boolean {
  if (!meetsMinSeverity(severity, config.minSeverity)) {
    return false;
  }
  if (ruleId && config.ignoreRules.has(ruleId.toLowerCase())) {
    return false;
  }
  return true;
}

function buildFindingRow(
  base: { repoId: string; scanId: string; userId: string },
  fields: Omit<FindingRow, "fingerprint" | "repoId" | "scanId" | "userId">
): FindingRow {
  return {
    ...base,
    ...fields,
    fingerprint: computeFindingFingerprint({
      category: fields.category,
      ruleId: fields.ruleId,
      file: fields.file,
      title: fields.title,
      snippet: fields.snippet,
    }),
  };
}

interface StaticMatchLike {
  description: string;
  line: number;
  remediation: string;
  ruleId?: string;
  severity: FindingRow["severity"];
  snippet: string;
  title: string;
}

interface LlmQueueItem {
  content: string;
  path: string;
  staticFindings: StaticFindingContext[];
}

function toStaticContext(rows: FindingRow[]): StaticFindingContext[] {
  return rows.map((f) => ({
    category: f.category,
    line: f.line,
    ruleId: f.ruleId,
    severity: f.severity,
    title: f.title,
  }));
}

function collectDetectorMatches(
  category: "ai" | "sast" | "secret",
  matches: StaticMatchLike[],
  lines: string[],
  filePath: string,
  base: { repoId: string; scanId: string; userId: string },
  repoConfig: RepoScanConfig,
  out: FindingRow[]
): void {
  for (const m of matches) {
    const ruleId = m.ruleId ?? null;
    if (!isRuleAllowed(repoConfig, m.severity, ruleId)) {
      continue;
    }
    const directive = extractInlineIgnore(
      lines[m.line - 1] ?? "",
      m.line > 1 ? lines[m.line - 2] : undefined
    );
    if (isSuppressedByInline(directive, ruleId)) {
      continue;
    }
    out.push(
      buildFindingRow(base, {
        category,
        severity: m.severity,
        ruleId,
        title: m.title,
        description: m.description,
        file: filePath,
        line: m.line,
        snippet: m.snippet,
        remediation: m.remediation,
        llmEnriched: false,
      })
    );
  }
}

function scanCodeContent(
  content: string,
  filePath: string,
  input: ScanInput,
  repoConfig: RepoScanConfig
): { findings: FindingRow[]; hasFindings: boolean } {
  const lines = content.split("\n");
  const base = {
    scanId: input.scanId,
    repoId: input.repoId,
    userId: input.userId,
  };
  const rows: FindingRow[] = [];

  collectDetectorMatches(
    "secret",
    scanFileForSecrets(content, filePath),
    lines,
    filePath,
    base,
    repoConfig,
    rows
  );
  collectDetectorMatches(
    "sast",
    scanFileForPatterns(content, filePath),
    lines,
    filePath,
    base,
    repoConfig,
    rows
  );
  collectDetectorMatches(
    "ai",
    scanFileForAiSecurity(content, filePath),
    lines,
    filePath,
    base,
    repoConfig,
    rows
  );

  return { findings: rows, hasFindings: rows.length > 0 };
}

async function fetchAndScanFile(
  octokit: ReturnType<typeof createOctokit>,
  filePath: string,
  input: ScanInput,
  repoConfig: RepoScanConfig
): Promise<{
  content: string;
  findings: FindingRow[];
  hasFindings: boolean;
} | null> {
  let content: string | null;
  try {
    content = await getFileContent(
      octokit,
      input.owner,
      input.repoName,
      filePath
    );
  } catch (err) {
    if (!(err instanceof GitHubApiError)) {
      throw err;
    }
    logger.warn(
      { scanId: input.scanId, file: filePath, reason: toRedactedMessage(err) },
      "skipping unreadable file"
    );
    return null;
  }
  if (!content) {
    return null;
  }

  const result = scanCodeContent(content, filePath, input, repoConfig);
  return { content, ...result };
}

const LLM_PHASE_TIMEOUT_MS = 180_000; // 3 minutes hard cap
const LLM_CONCURRENCY = 5;

async function runLlmPhase(
  db: Db,
  llmQueue: LlmQueueItem[],
  llmConfig: LlmConfig,
  input: ScanInput,
  repoConfig: RepoScanConfig
): Promise<string | null> {
  const toReview = llmQueue.slice(0, 30);
  const deadline = Date.now() + LLM_PHASE_TIMEOUT_MS;
  const pending = [...toReview];
  let aborted = false;
  let lastError: string | null = null;

  const workers = Array.from(
    { length: Math.min(LLM_CONCURRENCY, toReview.length) },
    async () => {
      while (pending.length > 0 && !aborted) {
        if (Date.now() > deadline) {
          return;
        }
        await checkCancelled(db, input.scanId);
        const item = pending.shift();
        if (!item) {
          return;
        }
        const { findings: llmFindings, error } = await reviewFileWithLlm(
          item.path,
          item.content,
          llmConfig,
          item.staticFindings
        );
        if (error) {
          lastError = error;
        }
        if (aborted) {
          return;
        }
        const rows: FindingRow[] = llmFindings
          .filter((f) => meetsMinSeverity(f.severity, repoConfig.minSeverity))
          .map((f) =>
            buildFindingRow(
              {
                scanId: input.scanId,
                repoId: input.repoId,
                userId: input.userId,
              },
              {
                category: "llm",
                severity: f.severity,
                ruleId: null,
                title: f.title,
                description: f.description,
                file: f.file,
                line: f.line,
                snippet: f.snippet,
                remediation: f.remediation,
                llmEnriched: true,
              }
            )
          );
        await insertFindingsBatch(db, rows);
      }
    }
  );

  try {
    await Promise.all(workers);
  } catch (err) {
    aborted = true;
    if (err instanceof ScanCancelledError) {
      throw err;
    }
  }

  return lastError;
}

async function phaseDepAudit(
  db: Db,
  input: ScanInput,
  steps: ProgressStep[],
  manifests: PackageManifest[],
  repoConfig: RepoScanConfig
): Promise<ProgressStep[]> {
  let s = await pushProgress(db, input.scanId, steps, {
    key: "audit_deps",
    label: "Auditing dependencies...",
    status: "running",
    detail: null,
  });

  const filteredManifests = manifests.filter(
    (m) => !shouldIgnorePath(m.path, repoConfig)
  );
  const totalPackages =
    extractDependenciesFromManifests(filteredManifests).length;
  const rawVulns = await auditDependencies(filteredManifests);
  const depsVulns = rawVulns.filter((v) =>
    isRuleAllowed(repoConfig, v.severity, v.ruleId ?? v.cveId)
  );

  s = await updateLastProgress(db, input.scanId, s, {
    status: depsVulns.length > 0 ? "warn" : "done",
    detail:
      totalPackages > 0
        ? `${totalPackages} packages · ${depsVulns.length} vulnerable`
        : `${depsVulns.length} vulnerabilities`,
  });

  const base = {
    scanId: input.scanId,
    repoId: input.repoId,
    userId: input.userId,
  };
  const rows: FindingRow[] = depsVulns.map((vuln) =>
    buildFindingRow(base, {
      category: "dependency",
      severity: vuln.severity,
      ruleId: vuln.ruleId ?? vuln.cveId ?? null,
      title: vuln.title,
      description: [
        vuln.description,
        vuln.cveId ? `CVE: ${vuln.cveId}` : null,
        `Package: ${vuln.packageName}@${vuln.installedVersion}`,
        vuln.fixedIn ? `Fixed in: ${vuln.fixedIn}` : null,
      ]
        .filter(Boolean)
        .join("\n"),
      file: vuln.manifestPath,
      line: null,
      snippet: null,
      remediation: vuln.remediation,
      llmEnriched: false,
    })
  );

  await insertFindingsBatch(db, rows);
  return s;
}

async function phaseArchiveCodeScan(
  db: Db,
  input: ScanInput,
  steps: ProgressStep[],
  totalFiles: number,
  codeFiles: ArchiveFile[],
  repoConfig: RepoScanConfig
): Promise<{
  filesScanned: number;
  llmQueue: LlmQueueItem[];
  steps: ProgressStep[];
}> {
  const activeFiles = codeFiles.filter(
    (f) => !shouldIgnorePath(f.path, repoConfig)
  );
  let s = await pushProgress(db, input.scanId, steps, {
    key: "fetch_tree",
    label: "Downloading archive...",
    status: "done",
    detail: `${totalFiles} files · ${activeFiles.length} scannable`,
  });

  s = await pushProgress(db, input.scanId, s, {
    key: "scan_code",
    label: "Scanning code patterns...",
    status: "running",
    detail: null,
  });

  let filesScanned = 0;
  let filesWithFindings = 0;
  const llmQueue: LlmQueueItem[] = [];
  const pendingRows: FindingRow[] = [];

  try {
    for (const [i, file] of activeFiles.entries()) {
      if (i > 0 && i % CANCEL_CHECK_INTERVAL === 0) {
        await checkCancelled(db, input.scanId);
      }
      if (!file.content) {
        continue;
      }
      const result = scanCodeContent(
        file.content,
        file.path,
        input,
        repoConfig
      );
      filesScanned++;
      if (result.hasFindings) {
        filesWithFindings++;
        pendingRows.push(...result.findings);
      }
      if (
        input.llmConfig &&
        (result.hasFindings || isLlmPriorityFile(file.path))
      ) {
        llmQueue.push({
          path: file.path,
          content: file.content,
          staticFindings: toStaticContext(result.findings),
        });
      }
    }
    await checkCancelled(db, input.scanId);
  } catch (err) {
    if (err instanceof ScanCancelledError) {
      await updateLastProgress(db, input.scanId, s, {
        status: "error",
        detail: "interrupted",
      });
    }
    throw err;
  }

  await insertFindingsBatch(db, pendingRows);
  s = await updateLastProgress(db, input.scanId, s, {
    status: filesWithFindings > 0 ? "warn" : "done",
    detail: `${filesScanned} files · ${filesWithFindings} flagged`,
  });
  return { steps: s, filesScanned, llmQueue };
}

async function phaseTreeCodeScan(
  db: Db,
  octokit: ReturnType<typeof createOctokit>,
  input: ScanInput,
  steps: ProgressStep[],
  tree: TreeEntry[],
  repoConfig: RepoScanConfig
): Promise<{
  filesScanned: number;
  llmQueue: LlmQueueItem[];
  steps: ProgressStep[];
}> {
  const scannableFiles = tree.filter(
    (e) =>
      e.type === "blob" &&
      shouldScanFile(e.path) &&
      !shouldIgnorePath(e.path, repoConfig)
  );
  let s = await pushProgress(db, input.scanId, steps, {
    key: "fetch_tree",
    label: "Fetching file tree...",
    status: "running",
    detail: null,
  });
  s = await updateLastProgress(db, input.scanId, s, {
    status: "done",
    detail: `${tree.length} files · ${scannableFiles.length} scannable`,
  });

  s = await pushProgress(db, input.scanId, s, {
    key: "scan_code",
    label: "Scanning code patterns...",
    status: "running",
    detail: null,
  });

  let filesScanned = 0;
  let filesWithFindings = 0;
  const llmQueue: LlmQueueItem[] = [];
  const pendingRows: FindingRow[] = [];

  try {
    for (const file of scannableFiles) {
      await checkCancelled(db, input.scanId);
      const result = await fetchAndScanFile(
        octokit,
        file.path,
        input,
        repoConfig
      );
      if (!result) {
        continue;
      }
      filesScanned++;
      if (result.hasFindings) {
        filesWithFindings++;
        pendingRows.push(...result.findings);
      }
      if (
        input.llmConfig &&
        (result.hasFindings || isLlmPriorityFile(file.path))
      ) {
        llmQueue.push({
          path: file.path,
          content: result.content,
          staticFindings: toStaticContext(result.findings),
        });
      }
    }
  } catch (err) {
    if (err instanceof ScanCancelledError) {
      await updateLastProgress(db, input.scanId, s, {
        status: "error",
        detail: "interrupted",
      });
    }
    throw err;
  }

  await insertFindingsBatch(db, pendingRows);
  s = await updateLastProgress(db, input.scanId, s, {
    status: filesWithFindings > 0 ? "warn" : "done",
    detail: `${filesScanned} files · ${filesWithFindings} flagged`,
  });
  return { steps: s, filesScanned, llmQueue };
}

async function tryDownloadArchive(
  octokit: ReturnType<typeof createOctokit>,
  input: ScanInput
): Promise<ExtractTarResult | null> {
  try {
    const archive = await downloadRepoArchive(
      octokit,
      input.owner,
      input.repoName,
      input.defaultBranch,
      { shouldExtract: shouldExtractFromArchive }
    );
    return archive ?? null;
  } catch (err) {
    if (err instanceof ArchiveLimitError) {
      logger.warn(
        { scanId: input.scanId, reason: err.message },
        "archive exceeded limit — falling back to git tree scan"
      );
      return null;
    }
    throw err;
  }
}

function partitionArchiveFiles(archive: ExtractTarResult): {
  codeFiles: ArchiveFile[];
  configFile: ArchiveFile | null;
  manifests: PackageManifest[];
} {
  const manifests: PackageManifest[] = [];
  const codeFiles: ArchiveFile[] = [];
  let configFile: ArchiveFile | null = null;

  for (const file of archive.files) {
    if (isRepoConfigFile(file.path) && !configFile) {
      configFile = file;
    }
    const manifestType = detectManifestType(file.path);
    if (manifestType) {
      manifests.push({
        type: manifestType,
        path: file.path,
        content: file.content,
      });
    }
    if (shouldScanFile(file.path)) {
      codeFiles.push(file);
    }
  }

  return { manifests, codeFiles, configFile };
}

async function resolveTreeRepoConfig(
  octokit: ReturnType<typeof createOctokit>,
  input: ScanInput,
  knownPaths: Set<string>
): Promise<{ path: string; content: string } | null> {
  const configPath = [".trespass.yml", ".trespass.yaml"].find((p) =>
    knownPaths.has(p)
  );
  if (!configPath) {
    return null;
  }
  const content = await getFileContent(
    octokit,
    input.owner,
    input.repoName,
    configPath
  ).catch(() => null);
  return content ? { path: configPath, content } : null;
}

async function recordRepoConfigStep(
  db: Db,
  scanId: string,
  steps: ProgressStep[],
  configFile: { path: string; content: string } | null
): Promise<{ config: RepoScanConfig; steps: ProgressStep[] }> {
  if (!configFile) {
    return { config: DEFAULT_REPO_CONFIG, steps };
  }
  const { config, warning } = parseRepoConfig(configFile.content);
  const parts = [
    config.ignorePaths.length > 0
      ? `${config.ignorePaths.length} ignored paths`
      : null,
    config.ignoreRules.size > 0
      ? `${config.ignoreRules.size} ignored rules`
      : null,
    config.minSeverity === "info" ? null : `min ${config.minSeverity}`,
  ].filter(Boolean);

  const detail = warning ?? (parts.length > 0 ? parts.join(" · ") : "active");
  const nextSteps = await pushProgress(db, scanId, steps, {
    key: "repo_config",
    label: `Loaded ${configFile.path}`,
    status: warning ? "warn" : "done",
    detail,
  });
  return { config, steps: nextSteps };
}

export async function runScan(input: ScanInput): Promise<void> {
  const db = createDb();
  const startedAt = new Date();

  await db
    .update(scan)
    .set({
      status: "running",
      startedAt,
      progress: [],
      branch: input.defaultBranch,
    })
    .where(eq(scan.id, input.scanId));

  emitScanUpdate(input.scanId, {
    status: "running",
    progress: [],
    startedAt: startedAt.toISOString(),
  });

  try {
    const octokit = createOctokit(input.pat);
    const archive = await tryDownloadArchive(octokit, input);

    if (archive?.commitSha) {
      await db
        .update(scan)
        .set({ commitSha: archive.commitSha })
        .where(eq(scan.id, input.scanId));
      emitScanUpdate(input.scanId, {
        status: "running",
        commitSha: archive.commitSha,
      });
    }

    let steps: ProgressStep[] = [];
    let repoConfig = DEFAULT_REPO_CONFIG;
    let filesScanned: number;
    let llmQueue: LlmQueueItem[];

    if (archive) {
      const { manifests, codeFiles, configFile } =
        partitionArchiveFiles(archive);
      const cfgResult = await recordRepoConfigStep(
        db,
        input.scanId,
        steps,
        configFile
      );
      repoConfig = cfgResult.config;
      steps = await phaseDepAudit(
        db,
        input,
        cfgResult.steps,
        manifests,
        repoConfig
      );
      await checkCancelled(db, input.scanId);

      const codeResult = await phaseArchiveCodeScan(
        db,
        input,
        steps,
        archive.totalFiles,
        codeFiles,
        repoConfig
      );
      steps = codeResult.steps;
      filesScanned = codeResult.filesScanned;
      llmQueue = codeResult.llmQueue;
    } else {
      const tree = await getFileTree(
        octokit,
        input.owner,
        input.repoName,
        input.defaultBranch
      );
      const knownPaths = new Set(tree.map((e) => e.path));
      const configFile = await resolveTreeRepoConfig(
        octokit,
        input,
        knownPaths
      );
      const cfgResult = await recordRepoConfigStep(
        db,
        input.scanId,
        steps,
        configFile
      );
      repoConfig = cfgResult.config;
      const manifests = await getPackageManifests(
        octokit,
        input.owner,
        input.repoName,
        knownPaths
      );
      steps = await phaseDepAudit(
        db,
        input,
        cfgResult.steps,
        manifests,
        repoConfig
      );
      await checkCancelled(db, input.scanId);

      const codeResult = await phaseTreeCodeScan(
        db,
        octokit,
        input,
        steps,
        tree,
        repoConfig
      );
      steps = codeResult.steps;
      filesScanned = codeResult.filesScanned;
      llmQueue = codeResult.llmQueue;
    }

    await checkCancelled(db, input.scanId);

    let llmEnriched = false;
    if (input.llmConfig && llmQueue.length > 0) {
      steps = await pushProgress(db, input.scanId, steps, {
        key: "llm_review",
        label: "LLM code review...",
        status: "running",
        detail: null,
      });
      const llmError = await runLlmPhase(
        db,
        llmQueue,
        input.llmConfig,
        input,
        repoConfig
      );
      llmEnriched = true;
      await updateLastProgress(db, input.scanId, steps, {
        status: llmError ? "warn" : "done",
        detail: llmError
          ? `LLM review error: ${llmError.slice(0, 120)}`
          : `${Math.min(llmQueue.length, 30)} files reviewed`,
      });
    }

    const allFindings = await db
      .select({ severity: finding.severity })
      .from(finding)
      .where(eq(finding.scanId, input.scanId));

    const summary = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      info: 0,
      total: allFindings.length,
      filesScanned,
      llmEnriched,
    };
    for (const f of allFindings) {
      summary[f.severity]++;
    }

    const finishedAt = new Date();
    await db
      .update(scan)
      .set({ status: "done", finishedAt, summary })
      .where(and(eq(scan.id, input.scanId), eq(scan.status, "running")));
    emitScanUpdate(input.scanId, {
      status: "done",
      summary,
      finishedAt: finishedAt.toISOString(),
    });
  } catch (err) {
    if (err instanceof ScanCancelledError) {
      return;
    }
    const message = toRedactedMessage(err);
    const finishedAt = new Date();
    await db
      .update(scan)
      .set({ status: "error", finishedAt, error: message })
      .where(and(eq(scan.id, input.scanId), eq(scan.status, "running")));
    emitScanUpdate(input.scanId, {
      status: "error",
      error: message,
      finishedAt: finishedAt.toISOString(),
    });
  }
}

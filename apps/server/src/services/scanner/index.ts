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
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";

import { logger } from "../../lib/logger";
import { toRedactedMessage } from "../../lib/redact";
import { auditDependencies } from "./deps-auditor";
import type { LlmConfig } from "./llm-reviewer";
import { reviewFileWithLlm } from "./llm-reviewer";
import { extractDependenciesFromManifests } from "./lockfile-parsers";
import { scanFileForPatterns } from "./sast-patterns";
import { scanFileForSecrets } from "./secrets-detector";

const SCANNABLE_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "go",
  "rb",
  "php",
  "java",
  "env",
  "yaml",
  "yml",
  "json",
  "toml",
  "sh",
  "bash",
]);

const SKIP_PATH_PATTERNS = [
  /node_modules\//,
  /\.git\//,
  /dist\//,
  /build\//,
  /\.next\//,
  /\.nuxt\//,
  /coverage\//,
  /\.cache\//,
  /vendor\//,
  /__pycache__\//,
  /\.venv\//,
  /venv\//,
];

function isSkippedPath(path: string): boolean {
  return SKIP_PATH_PATTERNS.some((p) => p.test(path));
}

function shouldScan(path: string): boolean {
  if (isSkippedPath(path)) {
    return false;
  }
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return SCANNABLE_EXTENSIONS.has(ext);
}

function shouldExtractFromArchive(path: string): boolean {
  if (isSkippedPath(path)) {
    return false;
  }
  return shouldScan(path) || detectManifestType(path) !== null;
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
];

function isLlmPriorityFile(path: string): boolean {
  return LLM_PRIORITY_PATTERNS.some((p) => p.test(path));
}

interface FindingRow {
  category: "dependency" | "llm" | "sast" | "secret";
  description: string;
  file: null | string;
  line: null | number;
  llmEnriched: boolean;
  remediation: string;
  repoId: string;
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

function scanCodeContent(
  content: string,
  filePath: string,
  input: ScanInput
): { findings: FindingRow[]; hasFindings: boolean } {
  const base = {
    scanId: input.scanId,
    repoId: input.repoId,
    userId: input.userId,
    file: filePath,
    llmEnriched: false as const,
  };

  const rows: FindingRow[] = [];

  for (const m of scanFileForSecrets(content, filePath)) {
    rows.push({
      ...base,
      category: "secret",
      severity: m.severity,
      title: m.title,
      description: m.description,
      line: m.line,
      snippet: m.snippet,
      remediation: m.remediation,
    });
  }

  for (const m of scanFileForPatterns(content, filePath)) {
    rows.push({
      ...base,
      category: "sast",
      severity: m.severity,
      title: m.title,
      description: m.description,
      line: m.line,
      snippet: m.snippet,
      remediation: m.remediation,
    });
  }

  return { findings: rows, hasFindings: rows.length > 0 };
}

async function fetchAndScanFile(
  octokit: ReturnType<typeof createOctokit>,
  filePath: string,
  input: ScanInput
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

  const result = scanCodeContent(content, filePath, input);
  return { content, ...result };
}

const LLM_PHASE_TIMEOUT_MS = 180_000; // 3 minutes hard cap
const LLM_CONCURRENCY = 5;

async function runLlmPhase(
  db: Db,
  llmQueue: { path: string; content: string }[],
  llmConfig: LlmConfig,
  input: ScanInput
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
          llmConfig
        );
        if (error) {
          lastError = error;
        }
        if (aborted) {
          return;
        }
        const rows: FindingRow[] = llmFindings.map((f) => ({
          scanId: input.scanId,
          repoId: input.repoId,
          userId: input.userId,
          category: "llm",
          severity: f.severity,
          title: f.title,
          description: f.description,
          file: f.file,
          line: f.line,
          snippet: f.snippet,
          remediation: f.remediation,
          llmEnriched: true,
        }));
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
  manifests: PackageManifest[]
): Promise<ProgressStep[]> {
  let s = await pushProgress(db, input.scanId, steps, {
    key: "audit_deps",
    label: "Auditing dependencies...",
    status: "running",
    detail: null,
  });

  const totalPackages = extractDependenciesFromManifests(manifests).length;
  const depsVulns = await auditDependencies(manifests);
  s = await updateLastProgress(db, input.scanId, s, {
    status: depsVulns.length > 0 ? "warn" : "done",
    detail:
      totalPackages > 0
        ? `${totalPackages} packages · ${depsVulns.length} vulnerable`
        : `${depsVulns.length} vulnerabilities`,
  });

  const rows: FindingRow[] = depsVulns.map((vuln) => ({
    scanId: input.scanId,
    repoId: input.repoId,
    userId: input.userId,
    category: "dependency",
    severity: vuln.severity,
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
  }));

  await insertFindingsBatch(db, rows);
  return s;
}

async function phaseArchiveCodeScan(
  db: Db,
  input: ScanInput,
  steps: ProgressStep[],
  totalFiles: number,
  codeFiles: ArchiveFile[]
): Promise<{
  filesScanned: number;
  llmQueue: { path: string; content: string }[];
  steps: ProgressStep[];
}> {
  let s = await pushProgress(db, input.scanId, steps, {
    key: "fetch_tree",
    label: "Downloading archive...",
    status: "done",
    detail: `${totalFiles} files · ${codeFiles.length} scannable`,
  });

  s = await pushProgress(db, input.scanId, s, {
    key: "scan_code",
    label: "Scanning code patterns...",
    status: "running",
    detail: null,
  });

  let filesScanned = 0;
  let filesWithFindings = 0;
  const llmQueue: { path: string; content: string }[] = [];
  const pendingRows: FindingRow[] = [];

  try {
    for (const [i, file] of codeFiles.entries()) {
      if (i > 0 && i % CANCEL_CHECK_INTERVAL === 0) {
        await checkCancelled(db, input.scanId);
      }
      if (!file.content) {
        continue;
      }
      const result = scanCodeContent(file.content, file.path, input);
      filesScanned++;
      if (result.hasFindings) {
        filesWithFindings++;
        pendingRows.push(...result.findings);
      }
      if (
        input.llmConfig &&
        (result.hasFindings || isLlmPriorityFile(file.path))
      ) {
        llmQueue.push({ path: file.path, content: file.content });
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
  tree: TreeEntry[]
): Promise<{
  filesScanned: number;
  llmQueue: { path: string; content: string }[];
  steps: ProgressStep[];
}> {
  const scannableFiles = tree.filter(
    (e) => e.type === "blob" && shouldScan(e.path)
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
  const llmQueue: { path: string; content: string }[] = [];
  const pendingRows: FindingRow[] = [];

  try {
    for (const file of scannableFiles) {
      await checkCancelled(db, input.scanId);
      const result = await fetchAndScanFile(octokit, file.path, input);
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
        llmQueue.push({ path: file.path, content: result.content });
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
  manifests: PackageManifest[];
} {
  const manifests: PackageManifest[] = [];
  const codeFiles: ArchiveFile[] = [];

  for (const file of archive.files) {
    const manifestType = detectManifestType(file.path);
    if (manifestType) {
      manifests.push({
        type: manifestType,
        path: file.path,
        content: file.content,
      });
    }
    if (shouldScan(file.path)) {
      codeFiles.push(file);
    }
  }

  return { manifests, codeFiles };
}

export async function runScan(input: ScanInput): Promise<void> {
  const db = createDb();

  await db
    .update(scan)
    .set({ status: "running", startedAt: new Date(), progress: [] })
    .where(eq(scan.id, input.scanId));

  try {
    const octokit = createOctokit(input.pat);
    const archive = await tryDownloadArchive(octokit, input);

    let steps: ProgressStep[];
    let filesScanned: number;
    let llmQueue: { path: string; content: string }[];

    if (archive) {
      const { manifests, codeFiles } = partitionArchiveFiles(archive);
      steps = await phaseDepAudit(db, input, [], manifests);
      await checkCancelled(db, input.scanId);

      const codeResult = await phaseArchiveCodeScan(
        db,
        input,
        steps,
        archive.totalFiles,
        codeFiles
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
      const manifests = await getPackageManifests(
        octokit,
        input.owner,
        input.repoName,
        knownPaths
      );
      steps = await phaseDepAudit(db, input, [], manifests);
      await checkCancelled(db, input.scanId);

      const codeResult = await phaseTreeCodeScan(
        db,
        octokit,
        input,
        steps,
        tree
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
      const llmError = await runLlmPhase(db, llmQueue, input.llmConfig, input);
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

    await db
      .update(scan)
      .set({ status: "done", finishedAt: new Date(), summary })
      .where(and(eq(scan.id, input.scanId), eq(scan.status, "running")));
  } catch (err) {
    if (err instanceof ScanCancelledError) {
      return;
    }
    const message = toRedactedMessage(err);
    await db
      .update(scan)
      .set({ status: "error", finishedAt: new Date(), error: message })
      .where(and(eq(scan.id, input.scanId), eq(scan.status, "running")));
  }
}

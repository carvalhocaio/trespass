import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

import { scanFileForAiSecurity } from "./ai-security";
import { auditDependencies } from "./deps-auditor";
import {
  detectManifestType,
  isSkippedPath,
  shouldScanFile,
} from "./file-filter";
import { computeFindingFingerprint } from "./fingerprint";
import type { PackageManifest } from "./lockfile-parsers";
import {
  DEFAULT_REPO_CONFIG,
  extractInlineIgnore,
  isRepoConfigFile,
  isSuppressedByInline,
  type MinSeverityLevel,
  meetsMinSeverity,
  parseRepoConfig,
  type RepoScanConfig,
  shouldIgnorePath,
} from "./repo-config";
import { scanFileForPatterns } from "./sast-patterns";
import { scanFileForSecrets } from "./secrets-detector";

export interface DirectoryFinding {
  category: "ai" | "dependency" | "sast" | "secret";
  description: string;
  file: string | null;
  fingerprint: string;
  line: number | null;
  remediation: string;
  ruleId: string | null;
  severity: "critical" | "high" | "info" | "low" | "medium";
  snippet: string | null;
  title: string;
}

export interface DirectoryScanSummary {
  critical: number;
  filesScanned: number;
  high: number;
  info: number;
  low: number;
  manifestsScanned: number;
  medium: number;
  total: number;
}

export interface ScanDirectoryOptions {
  maxFileBytes?: number;
  minSeverity?: MinSeverityLevel;
  skipOsv?: boolean;
}

export interface DirectoryScanResult {
  configPath: string | null;
  configWarning: string | null;
  durationMs: number;
  findings: DirectoryFinding[];
  summary: DirectoryScanSummary;
  targetDir: string;
}

interface CollectedCodeFile {
  content: string;
  path: string;
}

interface WalkState {
  codeFiles: CollectedCodeFile[];
  configFile: { content: string; path: string } | null;
  manifests: PackageManifest[];
  maxFileBytes: number;
  rootDir: string;
}

interface RawStaticMatch {
  description: string;
  line: number;
  remediation: string;
  ruleId?: string;
  severity: DirectoryFinding["severity"];
  snippet: string;
  title: string;
}

const DEFAULT_MAX_FILE_BYTES = 1_048_576;
const BINARY_CHECK_BYTES = 8192;
const BACKSLASH_RE = /\\/g;

const SEVERITY_ORDER: Record<DirectoryFinding["severity"], number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

function toPosixRelative(rootDir: string, fullPath: string): string {
  return relative(rootDir, fullPath).replace(BACKSLASH_RE, "/");
}

function isBinaryBuffer(buf: Buffer): boolean {
  const limit = Math.min(buf.length, BINARY_CHECK_BYTES);
  for (let i = 0; i < limit; i++) {
    if (buf[i] === 0) {
      return true;
    }
  }
  return false;
}

async function readTextIfScannable(
  fullPath: string,
  maxFileBytes: number
): Promise<string | null> {
  const info = await stat(fullPath);
  if (info.size > maxFileBytes) {
    return null;
  }
  const buf = await readFile(fullPath);
  if (isBinaryBuffer(buf)) {
    return null;
  }
  return buf.toString("utf-8");
}

async function handleFileEntry(
  fullPath: string,
  relPath: string,
  state: WalkState
): Promise<void> {
  if (isRepoConfigFile(relPath)) {
    if (!state.configFile) {
      const content = await readTextIfScannable(fullPath, state.maxFileBytes);
      if (content !== null) {
        state.configFile = { path: relPath, content };
      }
    }
    return;
  }

  const manifestType = detectManifestType(relPath);
  const scanCode = shouldScanFile(relPath);
  if (!(manifestType || scanCode)) {
    return;
  }

  const content = await readTextIfScannable(fullPath, state.maxFileBytes);
  if (content === null) {
    return;
  }

  if (manifestType) {
    state.manifests.push({ type: manifestType, path: relPath, content });
  }
  if (scanCode) {
    state.codeFiles.push({ path: relPath, content });
  }
}

async function walkDirectory(
  currentDir: string,
  state: WalkState
): Promise<void> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      continue;
    }
    const fullPath = join(currentDir, entry.name);
    const relPath = toPosixRelative(state.rootDir, fullPath);

    if (entry.isDirectory()) {
      if (!isSkippedPath(`${relPath}/`)) {
        await walkDirectory(fullPath, state);
      }
      continue;
    }

    if (entry.isFile()) {
      await handleFileEntry(fullPath, relPath, state);
    }
  }
}

function isRuleAllowed(
  config: RepoScanConfig,
  severity: DirectoryFinding["severity"],
  ruleId: string | null
): boolean {
  if (!meetsMinSeverity(severity, config.minSeverity)) {
    return false;
  }
  if (ruleId && config.ignoreRules.has(ruleId.toLowerCase())) {
    return false;
  }
  return true;
}

function collectStaticMatches(
  category: "ai" | "sast" | "secret",
  matches: RawStaticMatch[],
  lines: string[],
  filePath: string,
  repoConfig: RepoScanConfig,
  out: DirectoryFinding[]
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
    out.push({
      category,
      severity: m.severity,
      ruleId,
      title: m.title,
      description: m.description,
      file: filePath,
      line: m.line,
      snippet: m.snippet,
      remediation: m.remediation,
      fingerprint: computeFindingFingerprint({
        category,
        ruleId,
        file: filePath,
        title: m.title,
        snippet: m.snippet,
      }),
    });
  }
}

function buildSummary(
  findings: DirectoryFinding[],
  filesScanned: number,
  manifestsScanned: number
): DirectoryScanSummary {
  const summary: DirectoryScanSummary = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
    total: findings.length,
    filesScanned,
    manifestsScanned,
  };
  for (const f of findings) {
    summary[f.severity]++;
  }
  return summary;
}

function sortFindings(findings: DirectoryFinding[]): DirectoryFinding[] {
  return findings.sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity];
    if (sevDiff !== 0) {
      return sevDiff;
    }
    const fileCmp = (a.file ?? "").localeCompare(b.file ?? "");
    if (fileCmp !== 0) {
      return fileCmp;
    }
    return (a.line ?? 0) - (b.line ?? 0);
  });
}

/**
 * Runs Trespass static detectors (secrets + Shannon entropy, SAST, AI/MCP
 * security) and optional OSV.dev dependency auditing on a local directory.
 */
export async function scanDirectory(
  dirPath: string,
  options: ScanDirectoryOptions = {}
): Promise<DirectoryScanResult> {
  const startedAt = Date.now();
  const targetDir = resolve(dirPath);
  const targetInfo = await stat(targetDir);
  if (!targetInfo.isDirectory()) {
    throw new Error(`Target path is not a directory: ${targetDir}`);
  }

  const state: WalkState = {
    rootDir: targetDir,
    maxFileBytes: options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES,
    configFile: null,
    codeFiles: [],
    manifests: [],
  };
  await walkDirectory(targetDir, state);

  let repoConfig = DEFAULT_REPO_CONFIG;
  let configWarning: string | null = null;
  if (state.configFile) {
    const parsed = parseRepoConfig(state.configFile.content);
    repoConfig = parsed.config;
    configWarning = parsed.warning;
  }
  if (options.minSeverity) {
    repoConfig = { ...repoConfig, minSeverity: options.minSeverity };
  }

  const activeCodeFiles = state.codeFiles.filter(
    (f) => !shouldIgnorePath(f.path, repoConfig)
  );
  const activeManifests = state.manifests.filter(
    (m) => !shouldIgnorePath(m.path, repoConfig)
  );

  const findings: DirectoryFinding[] = [];
  for (const file of activeCodeFiles) {
    const lines = file.content.split("\n");
    collectStaticMatches(
      "secret",
      scanFileForSecrets(file.content, file.path),
      lines,
      file.path,
      repoConfig,
      findings
    );
    collectStaticMatches(
      "sast",
      scanFileForPatterns(file.content, file.path),
      lines,
      file.path,
      repoConfig,
      findings
    );
    collectStaticMatches(
      "ai",
      scanFileForAiSecurity(file.content, file.path),
      lines,
      file.path,
      repoConfig,
      findings
    );
  }

  if (!options.skipOsv && activeManifests.length > 0) {
    const rawVulns = await auditDependencies(activeManifests);
    for (const vuln of rawVulns) {
      const ruleId = vuln.ruleId ?? vuln.cveId ?? null;
      if (!isRuleAllowed(repoConfig, vuln.severity, ruleId)) {
        continue;
      }
      const description = [
        vuln.description,
        vuln.cveId ? `CVE: ${vuln.cveId}` : null,
        `Package: ${vuln.packageName}@${vuln.installedVersion}`,
        vuln.fixedIn ? `Fixed in: ${vuln.fixedIn}` : null,
      ]
        .filter(Boolean)
        .join("\n");

      findings.push({
        category: "dependency",
        severity: vuln.severity,
        ruleId,
        title: vuln.title,
        description,
        file: vuln.manifestPath,
        line: null,
        snippet: null,
        remediation: vuln.remediation,
        fingerprint: computeFindingFingerprint({
          category: "dependency",
          ruleId,
          file: vuln.manifestPath,
          title: vuln.title,
          snippet: null,
        }),
      });
    }
  }

  sortFindings(findings);

  return {
    targetDir,
    configPath: state.configFile?.path ?? null,
    configWarning,
    durationMs: Date.now() - startedAt,
    findings,
    summary: buildSummary(
      findings,
      activeCodeFiles.length,
      activeManifests.length
    ),
  };
}

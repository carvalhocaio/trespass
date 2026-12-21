import type {
  DirectoryFinding,
  DirectoryScanResult,
} from "@trespass/scanner/directory";
import { toSarifLog } from "@trespass/scanner/sarif";

export type OutputFormat = "pretty" | "json" | "sarif";
export type FailOnLevel =
  | "critical"
  | "high"
  | "medium"
  | "low"
  | "info"
  | "none";

const SEVERITY_RANK: Record<DirectoryFinding["severity"], number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

const ANSI = {
  reset: "\u001b[0m",
  bold: "\u001b[1m",
  dim: "\u001b[2m",
  cyan: "\u001b[36m",
  red: "\u001b[31m",
  yellow: "\u001b[33m",
  blue: "\u001b[34m",
  green: "\u001b[32m",
};

function paint(text: string, code: string, color: boolean): string {
  return color ? `${code}${text}${ANSI.reset}` : text;
}

function severityColor(sev: DirectoryFinding["severity"]): string {
  switch (sev) {
    case "critical":
    case "high":
      return ANSI.red;
    case "medium":
      return ANSI.yellow;
    case "low":
      return ANSI.blue;
    default:
      return ANSI.dim;
  }
}

/**
 * Returns true if any finding meets or exceeds the configured `--fail-on` threshold.
 */
export function shouldFailScan(
  findings: DirectoryFinding[],
  failOn: FailOnLevel
): boolean {
  if (failOn === "none") {
    return false;
  }
  const threshold = SEVERITY_RANK[failOn];
  return findings.some((f) => SEVERITY_RANK[f.severity] >= threshold);
}

/**
 * Formats directory scan output as a concise, Japanese-minimalist terminal report.
 */
export function formatPretty(
  result: DirectoryScanResult,
  options: { color: boolean }
): string {
  const { color } = options;
  const { summary } = result;
  const lines: string[] = [
    `${paint("TRESPASS", ANSI.bold + ANSI.cyan, color)} ${paint(result.targetDir, ANSI.dim, color)}`,
    paint(
      `${summary.filesScanned} files · ${summary.manifestsScanned} manifests · ${result.durationMs}ms`,
      ANSI.dim,
      color
    ),
  ];

  if (result.configPath) {
    const cfgLabel = result.configWarning
      ? `config ${result.configPath} (${result.configWarning})`
      : `config ${result.configPath}`;
    lines.push(paint(cfgLabel, ANSI.dim, color));
  }

  lines.push("");

  if (result.findings.length === 0) {
    lines.push(paint("✓ No security findings detected.", ANSI.green, color));
    return `${lines.join("\n")}\n`;
  }

  for (const f of result.findings) {
    const sevLabel = paint(
      f.severity.toUpperCase().padEnd(8),
      ANSI.bold + severityColor(f.severity),
      color
    );
    const loc = f.file
      ? `${f.file}${f.line === null ? "" : `:${f.line}`}`
      : "repository";
    const rule = f.ruleId ? paint(` [${f.ruleId}]`, ANSI.dim, color) : "";
    lines.push(`${sevLabel} ${f.title}${rule}`);
    lines.push(`         ${paint(loc, ANSI.cyan, color)}`);
    lines.push(`         ${paint(f.remediation, ANSI.dim, color)}`);
  }

  lines.push("");
  lines.push(
    `Summary: ${summary.total} total (${summary.critical} critical, ${summary.high} high, ${summary.medium} medium, ${summary.low} low, ${summary.info} info)`
  );
  return `${lines.join("\n")}\n`;
}

/**
 * Serializes a directory scan result into `pretty`, `json`, or `sarif` format.
 */
export function formatOutput(
  result: DirectoryScanResult,
  format: OutputFormat,
  options: { color: boolean; version: string }
): string {
  if (format === "json") {
    return `${JSON.stringify(result, null, 2)}\n`;
  }
  if (format === "sarif") {
    const sarif = toSarifLog(result.findings, { toolVersion: options.version });
    return `${JSON.stringify(sarif, null, 2)}\n`;
  }
  return formatPretty(result, { color: options.color });
}

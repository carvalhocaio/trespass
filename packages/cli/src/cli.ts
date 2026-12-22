import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";

import { scanDirectory } from "@trespass/scanner/directory";
import type { MinSeverityLevel } from "@trespass/scanner/repo-config";
import {
  type FailOnLevel,
  formatOutput,
  type OutputFormat,
  shouldFailScan,
} from "./formatters";

export const CLI_VERSION = "1.18.2";

export interface CliIo {
  stderr(text: string): void;
  stdout(text: string): void;
}

const DEFAULT_IO: CliIo = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
};

const VALID_FORMATS = new Set<OutputFormat>(["pretty", "json", "sarif"]);
const VALID_FAIL_ON = new Set<FailOnLevel>([
  "critical",
  "high",
  "medium",
  "low",
  "info",
  "none",
]);
const VALID_MIN_SEVERITY = new Set<MinSeverityLevel>([
  "critical",
  "high",
  "medium",
  "low",
  "info",
]);

const HELP_TEXT = `trespass v${CLI_VERSION} — static security, secrets, AI/MCP & dependency scanner

Usage:
  trespass scan [dir] [options]

Options:
  -f, --format <pretty|json|sarif>   Output format (default: pretty)
  -o, --output <file>                Write report to file instead of stdout
      --fail-on <level|none>         Exit 1 if severity >= level (default: high)
      --min-severity <level>         Override .trespass.yml min_severity
      --no-osv                       Skip OSV.dev dependency vulnerability checks
      --no-color                     Disable ANSI color output
  -v, --version                      Print version
  -h, --help                         Show this help message
`;

interface ParsedScanArgs {
  failOn: FailOnLevel;
  format: OutputFormat;
  help: boolean;
  minSeverity?: MinSeverityLevel;
  noColor: boolean;
  output?: string;
  skipOsv: boolean;
  targetDir: string;
  version: boolean;
}

function parseCliArgs(argv: string[]): ParsedScanArgs {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      format: { type: "string", short: "f" },
      output: { type: "string", short: "o" },
      "fail-on": { type: "string" },
      "min-severity": { type: "string" },
      "no-osv": { type: "boolean", default: false },
      "no-color": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  });

  if (values.help || values.version) {
    return {
      help: Boolean(values.help),
      version: Boolean(values.version),
      format: "pretty",
      failOn: "high",
      skipOsv: false,
      noColor: true,
      targetDir: ".",
    };
  }

  const command = positionals[0];
  if (command !== "scan") {
    throw new Error(
      command
        ? `Unknown command "${command}". Run "trespass --help" for usage.`
        : 'Missing command. Run "trespass scan ." or "trespass --help".'
    );
  }

  const format = (values.format ?? "pretty") as OutputFormat;
  if (!VALID_FORMATS.has(format)) {
    throw new Error(
      `Invalid --format "${format}". Use pretty, json, or sarif.`
    );
  }

  const failOn = (values["fail-on"] ?? "high") as FailOnLevel;
  if (!VALID_FAIL_ON.has(failOn)) {
    throw new Error(
      `Invalid --fail-on "${failOn}". Use critical, high, medium, low, info, or none.`
    );
  }

  const minSeverity = values["min-severity"] as MinSeverityLevel | undefined;
  if (minSeverity !== undefined && !VALID_MIN_SEVERITY.has(minSeverity)) {
    throw new Error(
      `Invalid --min-severity "${minSeverity}". Use critical, high, medium, low, or info.`
    );
  }

  return {
    help: false,
    version: false,
    format,
    failOn,
    minSeverity,
    output: values.output,
    skipOsv: Boolean(values["no-osv"]),
    noColor: Boolean(values["no-color"]),
    targetDir: positionals[1] ?? ".",
  };
}

/**
 * Executes the Trespass CLI and returns a process exit code (0 = pass, 1 = findings >= threshold, 2 = error).
 */
export async function runCli(
  argv: string[],
  io: CliIo = DEFAULT_IO
): Promise<number> {
  let args: ParsedScanArgs;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    io.stderr(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }

  if (args.help) {
    io.stdout(HELP_TEXT);
    return 0;
  }
  if (args.version) {
    io.stdout(`${CLI_VERSION}\n`);
    return 0;
  }

  try {
    const result = await scanDirectory(args.targetDir, {
      minSeverity: args.minSeverity,
      skipOsv: args.skipOsv,
    });
    const rendered = formatOutput(result, args.format, {
      color: !args.noColor && Boolean(process.stdout.isTTY),
      version: CLI_VERSION,
    });

    if (args.output) {
      const outPath = resolve(args.output);
      await mkdir(dirname(outPath), { recursive: true });
      await writeFile(outPath, rendered, "utf-8");
      io.stderr(
        `Wrote ${args.format.toUpperCase()} report (${result.summary.total} findings) to ${outPath}\n`
      );
    } else {
      io.stdout(rendered);
    }

    return shouldFailScan(result.findings, args.failOn) ? 1 : 0;
  } catch (err) {
    io.stderr(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
}

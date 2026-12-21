import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLI_VERSION, runCli } from "./cli";
import { formatPretty, shouldFailScan } from "./formatters";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "trespass-cli-test-"));
  tempDirs.push(dir);
  return dir;
}

function makeIo() {
  let out = "";
  let err = "";
  return {
    io: {
      stdout: (s: string) => {
        out += s;
      },
      stderr: (s: string) => {
        err += s;
      },
    },
    getOut: () => out,
    getErr: () => err,
  };
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("CLI — help, version & validation", () => {
  it("prints help and version cleanly", async () => {
    const helpIo = makeIo();
    expect(await runCli(["--help"], helpIo.io)).toBe(0);
    expect(helpIo.getOut()).toContain("trespass scan");

    const verIo = makeIo();
    expect(await runCli(["--version"], verIo.io)).toBe(0);
    expect(verIo.getOut().trim()).toBe(CLI_VERSION);

    const outSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    const errSpy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    expect(await runCli(["--version"])).toBe(0);
    expect(await runCli(["unknown"])).toBe(2);
    expect(outSpy).toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalled();
  });

  it("returns exit code 2 on invalid commands or options", async () => {
    const cases = [
      [],
      ["unknown"],
      ["scan", ".", "--format", "xml"],
      ["scan", ".", "--fail-on", "bogus"],
      ["scan", ".", "--min-severity", "bogus"],
      ["scan", ".", "--unknown-flag"],
    ];

    for (const argv of cases) {
      const cap = makeIo();
      expect(await runCli(argv, cap.io)).toBe(2);
      expect(cap.getErr().length).toBeGreaterThan(0);
    }
  });

  it("returns exit code 2 when target path does not exist", async () => {
    const cap = makeIo();
    const code = await runCli(
      ["scan", "/tmp/definitely-missing-trespass-dir-xyz", "--no-osv"],
      cap.io
    );
    expect(code).toBe(2);
    expect(cap.getErr()).toContain("Error:");
  });
});

describe("CLI — scan output formats & exit thresholds", () => {
  it("scans a directory in pretty, json, and sarif formats and respects --fail-on", async () => {
    const dir = await makeTempDir();
    await writeFile(join(dir, "app.ts"), `const x = ${"eval"}(input);\n`);

    const prettyCap = makeIo();
    expect(
      await runCli(
        ["scan", dir, "--no-osv", "--no-color", "--fail-on", "critical"],
        prettyCap.io
      )
    ).toBe(1);
    expect(prettyCap.getOut()).toContain("CRITICAL");
    expect(prettyCap.getOut()).toContain("eval-usage");

    const jsonCap = makeIo();
    expect(
      await runCli(
        ["scan", dir, "--no-osv", "--format", "json", "--fail-on", "none"],
        jsonCap.io
      )
    ).toBe(0);
    const parsedJson = JSON.parse(jsonCap.getOut()) as {
      summary: { critical: number };
    };
    expect(parsedJson.summary.critical).toBe(1);

    const outPath = join(dir, "reports/out.sarif");
    const sarifCap = makeIo();
    expect(
      await runCli(
        [
          "scan",
          dir,
          "--no-osv",
          "--format",
          "sarif",
          "--output",
          outPath,
          "--fail-on",
          "none",
        ],
        sarifCap.io
      )
    ).toBe(0);
    const sarifBody = JSON.parse(await readFile(outPath, "utf-8")) as {
      version: string;
      runs: { results: { ruleId: string }[] }[];
    };
    expect(sarifBody.version).toBe("2.1.0");
    expect(sarifBody.runs[0]?.results[0]?.ruleId).toBe("eval-usage");
    expect(sarifCap.getErr()).toContain("Wrote SARIF report");
  });

  it("formats clean directories and colorized severity output", async () => {
    const dir = await makeTempDir();
    await writeFile(join(dir, "clean.ts"), "export const ok = 1;\n");

    const cleanCap = makeIo();
    expect(
      await runCli(["scan", dir, "--no-osv", "--no-color"], cleanCap.io)
    ).toBe(0);
    expect(cleanCap.getOut()).toContain("No security findings detected.");

    const colorStr = formatPretty(
      {
        targetDir: dir,
        configPath: ".trespass.yml",
        configWarning: "bad min_severity",
        durationMs: 12,
        findings: [
          {
            category: "sast",
            severity: "medium",
            ruleId: "cors-wildcard",
            title: "CORS Wildcard",
            description: "cors",
            file: "api.ts",
            line: 2,
            snippet: "origin: '*'",
            remediation: "Restrict",
            fingerprint: "abc",
          },
          {
            category: "sast",
            severity: "low",
            ruleId: null,
            title: "Todo",
            description: "todo",
            file: null,
            line: null,
            snippet: null,
            remediation: "Fix",
            fingerprint: "def",
          },
          {
            category: "sast",
            severity: "info",
            ruleId: "debug-console-log",
            title: "Log",
            description: "log",
            file: "api.ts",
            line: null,
            snippet: null,
            remediation: "Remove",
            fingerprint: "ghi",
          },
        ],
        summary: {
          critical: 0,
          high: 0,
          medium: 1,
          low: 1,
          info: 1,
          total: 3,
          filesScanned: 1,
          manifestsScanned: 0,
        },
      },
      { color: true }
    );
    expect(colorStr).toContain("\u001b[");
    expect(colorStr).toContain("bad min_severity");
    expect(
      shouldFailScan(
        [
          {
            category: "sast",
            severity: "low",
            ruleId: null,
            title: "t",
            description: "d",
            file: null,
            line: null,
            snippet: null,
            remediation: "r",
            fingerprint: "f",
          },
        ],
        "high"
      )
    ).toBe(false);
  });
});

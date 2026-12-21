import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scanDirectory } from "./scan-directory";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "trespass-scan-dir-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.unstubAllGlobals();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("scanDirectory", () => {
  it("scans secrets, SAST, AI/MCP, applies .trespass.yml & inline ignores, and skips binary/symlink/oversized files", async () => {
    const dir = await makeTempDir();
    await mkdir(join(dir, "src"), { recursive: true });
    await mkdir(join(dir, "ignored"), { recursive: true });
    await mkdir(join(dir, "node_modules/pkg"), { recursive: true });
    await mkdir(join(dir, ".cursor"), { recursive: true });

    await writeFile(
      join(dir, ".trespass.yml"),
      [
        "min_severity: medium",
        "ignore_paths:",
        "  - ignored/**",
        "ignore_rules:",
        "  - weak-hash-md5",
      ].join("\n")
    );
    await writeFile(
      join(dir, "src/app.ts"),
      [
        `const a = ${"eval"}(userInput);`,
        `const b = ${"eval"}(safe); // trespass-ignore: eval-usage`,
        "const h = md5(password);",
        `const d = ${"eval"}(secondInput);`,
        `const dbg = ${"console"}.log(1);`,
      ].join("\n")
    );
    await writeFile(
      join(dir, "src/extra.ts"),
      `const c = ${"eval"}(moreInput);\n`
    );
    await writeFile(
      join(dir, ".cursor/mcp.json"),
      JSON.stringify({
        mcpServers: {
          gh: {
            command: "npx",
            args: ["-y", "mcp-server-unpinned"],
          },
        },
      })
    );
    await writeFile(join(dir, "ignored/skip.ts"), `const x = ${"eval"}(y);`);
    await writeFile(
      join(dir, "node_modules/pkg/index.js"),
      `const x = ${"eval"}(y);`
    );
    await writeFile(join(dir, "README.md"), "# docs");
    await writeFile(
      join(dir, "src/binary.ts"),
      Buffer.from([0x61, 0x00, 0x62])
    );
    await writeFile(join(dir, "src/huge.ts"), "a".repeat(2048));
    await symlink(join(dir, "src/app.ts"), join(dir, "src/link.ts"));

    const result = await scanDirectory(dir, {
      skipOsv: true,
      maxFileBytes: 1024,
    });

    expect(result.configPath).toBe(".trespass.yml");
    expect(result.configWarning).toBeNull();
    expect(result.summary.filesScanned).toBe(3);
    expect(result.findings.map((f) => f.ruleId)).toEqual([
      "eval-usage",
      "eval-usage",
      "eval-usage",
      "mcp-unpinned-npx",
    ]);
    expect(result.summary.critical).toBe(3);
    expect(result.summary.medium).toBe(1);
    expect(result.summary.total).toBe(4);
  });

  it("audits dependency manifests via OSV and respects minSeverity override & ignoreRules", async () => {
    const dir = await makeTempDir();
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({
        dependencies: { lodash: "4.17.20", chalk: "4.1.2" },
      })
    );
    await writeFile(
      join(dir, ".trespass.yml"),
      ["ignore_rules:", "  - CVE-2021-2"].join("\n")
    );

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [
            {
              vulns: [
                {
                  id: "GHSA-1",
                  aliases: ["CVE-2021-1"],
                  summary: "Critical lodash issue",
                  database_specific: { severity: "CRITICAL" },
                },
                {
                  id: "GHSA-2",
                  aliases: ["CVE-2021-2"],
                  summary: "Ignored rule",
                  database_specific: { severity: "HIGH" },
                },
              ],
            },
            {
              vulns: [
                {
                  id: "GHSA-3",
                  summary: "Low chalk note",
                  database_specific: { severity: "LOW" },
                },
              ],
            },
          ],
        }),
      })
    );

    const result = await scanDirectory(dir, { minSeverity: "high" });

    expect(result.summary.manifestsScanned).toBe(1);
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      category: "dependency",
      ruleId: "CVE-2021-1",
      severity: "critical",
      file: "package.json",
    });
  });

  it("throws when target path is a file instead of a directory", async () => {
    const dir = await makeTempDir();
    const filePath = join(dir, "single.ts");
    await writeFile(filePath, "const x = 1;");

    await expect(scanDirectory(filePath, { skipOsv: true })).rejects.toThrow(
      "Target path is not a directory"
    );
  });

  it("handles clean directories without .trespass.yml and OSV entries without CVE/fixedIn", async () => {
    const dir = await makeTempDir();
    await writeFile(join(dir, "clean.ts"), "export const ok = 1;\n");
    await writeFile(
      join(dir, "package.json"),
      JSON.stringify({ dependencies: { leftpad: "1.0.0" } })
    );

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [
            {
              vulns: [
                {
                  id: "GHSA-no-cve",
                  summary: "No CVE entry",
                  affected: [
                    {
                      ranges: [
                        { type: "SEMVER", events: [{ fixed: "1.0.1" }] },
                      ],
                    },
                  ],
                  database_specific: { severity: "MEDIUM" },
                },
              ],
            },
          ],
        }),
      })
    );

    const result = await scanDirectory(dir);
    expect(result.configPath).toBeNull();
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      ruleId: "GHSA-no-cve",
      severity: "medium",
    });
    expect(result.findings[0]?.description).toContain("Fixed in: 1.0.1");
  });
});

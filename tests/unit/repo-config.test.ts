import {
  extractInlineIgnore,
  isRepoConfigFile,
  isSuppressedByInline,
  matchesGlob,
  meetsMinSeverity,
  parseRepoConfig,
  shouldIgnorePath,
} from "@server/services/scanner/repo-config";
import { describe, expect, it } from "vitest";

describe("unit: repo-config", () => {
  it("detects .trespass.yml and .trespass.yaml at repo root", () => {
    expect(isRepoConfigFile(".trespass.yml")).toBe(true);
    expect(isRepoConfigFile("/.trespass.yaml")).toBe(true);
    expect(isRepoConfigFile("nested/.trespass.yml")).toBe(false);
  });

  it("parses block lists, inline arrays, comments, and min_severity", () => {
    const yaml = `
# Trespass configuration
min_severity: high
ignore_paths:
  - "fixtures/**"
  - docs/
ignore_rules: [debug-console-log, "eval-usage"]
unknown_key: ignored
not a key value line
- orphan_item
`;
    const { config, warning } = parseRepoConfig(yaml);

    expect(warning).toBeNull();
    expect(config.minSeverity).toBe("high");
    expect(config.ignorePaths).toEqual(["fixtures/**", "docs/"]);
    expect([...config.ignoreRules]).toEqual([
      "debug-console-log",
      "eval-usage",
    ]);
  });

  it("supports single-value list entries and reports unknown min_severity", () => {
    const yaml = `
min_severity: 'extreme'
ignore_paths: examples/*
ignore_rules: []
`;
    const { config, warning } = parseRepoConfig(yaml);

    expect(config.minSeverity).toBe("info");
    expect(warning).toContain("extreme");
    expect(config.ignorePaths).toEqual(["examples/*"]);
    expect(config.ignoreRules.size).toBe(0);
  });

  it("matches glob patterns accurately", () => {
    expect(matchesGlob("fixtures/a/b.ts", "fixtures/**")).toBe(true);
    expect(matchesGlob("docs/guide/intro.ts", "docs/")).toBe(true);
    expect(matchesGlob("src/a/foo.ts", "src/**/foo.ts")).toBe(true);
    expect(matchesGlob("src/foo.ts", "src/**/foo.ts")).toBe(true);
    expect(matchesGlob("foo.ts", "*.ts")).toBe(true);
    expect(matchesGlob("src/foo.ts", "src/*.ts")).toBe(true);
    expect(matchesGlob("src/a/foo.ts", "src/*.ts")).toBe(false);
    expect(matchesGlob("src/foo.ts", "src/f?o.ts")).toBe(true);
    expect(matchesGlob("src/bar.ts", "")).toBe(false);
    expect(matchesGlob("src/a/b/c.ts", "**/**/**/c.ts")).toBe(true);
    expect(matchesGlob("src/a/b/c.ts", "****/c.ts")).toBe(true);
    expect(
      matchesGlob(`${"a/".repeat(40)}x.ts`, `${"**/".repeat(30)}missing.ts`)
    ).toBe(false);
    expect(matchesGlob("src/a.ts", "a".repeat(201))).toBe(false);
    expect(
      shouldIgnorePath("fixtures/demo.ts", {
        ignorePaths: ["fixtures/**"],
        ignoreRules: new Set(),
        minSeverity: "info",
      })
    ).toBe(true);
  });

  it("evaluates severity thresholds accurately", () => {
    expect(meetsMinSeverity("critical", "high")).toBe(true);
    expect(meetsMinSeverity("high", "high")).toBe(true);
    expect(meetsMinSeverity("medium", "high")).toBe(false);
    expect(meetsMinSeverity("info", "low")).toBe(false);
  });

  it("parses inline trespass-ignore directives on current or previous comment lines", () => {
    const sameLineAll = extractInlineIgnore(
      "const x = eval(y); // trespass-ignore"
    );
    expect(isSuppressedByInline(sameLineAll, "eval-usage")).toBe(true);

    const emptyListTargeted = extractInlineIgnore(
      "const x = 1; // trespass-ignore: , ,"
    );
    expect(emptyListTargeted?.all).toBe(true);

    const prevLineTargeted = extractInlineIgnore(
      "const x = eval(y);",
      "# trespass-ignore-next-line: eval-usage, weak-hash-md5"
    );
    expect(isSuppressedByInline(prevLineTargeted, "eval-usage")).toBe(true);
    expect(isSuppressedByInline(prevLineTargeted, "sql-string-concat")).toBe(
      false
    );
    expect(isSuppressedByInline(prevLineTargeted, null)).toBe(false);

    expect(
      isSuppressedByInline(
        extractInlineIgnore("const x = eval(y);", "const notAComment = 1;"),
        "eval-usage"
      )
    ).toBe(false);

    const emptyRuleColon = extractInlineIgnore("eval(x); // trespass-ignore:");
    expect(isSuppressedByInline(emptyRuleColon, "eval-usage")).toBe(true);
  });
});

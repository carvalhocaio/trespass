import { describe, expect, it } from "vitest";
import { toSarifLog } from "./sarif";

describe("toSarifLog", () => {
  it("produces a valid SARIF 2.1.0 log with severity mapping, rule dedup, and secret redaction", () => {
    const log = toSarifLog(
      [
        {
          category: "secret",
          severity: "critical",
          ruleId: "aws-access-key",
          title: "AWS Access Key exposed in src/env.ts",
          description: "AWS Access Key ID found in source code.",
          file: "/src\\env.ts",
          line: 4,
          snippet: 'const k = "AKIASECRET1234567890";',
          remediation: "Revoke at AWS IAM.",
          fingerprint: "abcdef1234567890abcdef12",
        },
        {
          category: "sast",
          severity: "medium",
          ruleId: null,
          title: "CORS Wildcard!",
          description: "",
          file: "src/server.ts",
          line: 12,
          snippet: "origin: '*'",
          remediation: null,
          fingerprint: null,
        },
        {
          category: "sast",
          severity: "high",
          ruleId: "aws-access-key",
          title: "Duplicate rule id",
          description: "Should not duplicate rule in driver.rules",
          file: "src/other.ts",
          line: null,
          snippet: null,
          remediation: "Fix",
        },
        {
          category: "dependency",
          severity: "low",
          ruleId: "CVE-2024-0001",
          title: "Low vuln",
          description: "Minor issue",
          file: null,
          line: null,
        },
        {
          category: "llm",
          severity: "info",
          ruleId: null,
          title: "!!!",
          description: "Informational note",
          file: "src/info.ts",
          line: 0,
        },
      ],
      { toolVersion: "2.0.0" }
    );

    expect(log.version).toBe("2.1.0");
    expect(log.$schema).toBe("https://json.schemastore.org/sarif-2.1.0.json");
    const run = log.runs[0];
    expect(run.tool.driver.name).toBe("Trespass");
    expect(run.tool.driver.version).toBe("2.0.0");
    expect(run.tool.driver.rules).toHaveLength(4);

    const [secretResult, corsResult, dupRuleResult, depResult, infoResult] =
      run.results;
    expect(secretResult?.level).toBe("error");
    expect(
      secretResult?.locations?.[0]?.physicalLocation.artifactLocation.uri
    ).toBe("src/env.ts");
    expect(
      secretResult?.locations?.[0]?.physicalLocation.region?.snippet?.text
    ).toBe("[redacted secret]");
    expect(secretResult?.partialFingerprints?.primaryLocationLineHash).toBe(
      "abcdef1234567890abcdef12"
    );

    expect(corsResult?.ruleId).toBe("sast/cors-wildcard");
    expect(corsResult?.level).toBe("warning");
    expect(
      corsResult?.locations?.[0]?.physicalLocation.region?.snippet?.text
    ).toBe("origin: '*'");

    expect(
      dupRuleResult?.locations?.[0]?.physicalLocation.region
    ).toBeUndefined();
    expect(depResult?.level).toBe("note");
    expect(depResult?.locations).toBeUndefined();

    expect(infoResult?.ruleId).toBe("llm/finding");
    expect(infoResult?.level).toBe("note");
    expect(infoResult?.locations?.[0]?.physicalLocation.region).toBeUndefined();

    const secretRule = run.tool.driver.rules.find(
      (r) => r.id === "aws-access-key"
    );
    expect(secretRule?.properties.tags).toEqual(
      expect.arrayContaining([
        "security",
        "secret",
        "external/cwe/cwe-798",
        "owasp/a07:2021",
      ])
    );
    expect(secretRule?.properties.precision).toBe("high");

    const cveRule = run.tool.driver.rules.find((r) => r.id === "CVE-2024-0001");
    expect(cveRule?.properties.tags).toEqual(
      expect.arrayContaining([
        "security",
        "dependency",
        "external/cwe/cwe-1395",
        "owasp/a06:2021",
      ])
    );
  });
});

import { describe, expect, it } from "vitest";
import { formatCweSarifTag, getRuleMetadata } from "./rule-metadata";

describe("rule-metadata", () => {
  it("returns metadata for known static rules", () => {
    expect(getRuleMetadata("sql-string-concat")).toEqual({
      cwe: "CWE-89",
      owasp: "A03:2021",
      confidence: "high",
    });
    expect(getRuleMetadata("todo-fixme-security")).toEqual({
      cwe: "CWE-1059",
      confidence: "low",
    });
  });

  it("maps CVE, GHSA, and OSV advisory IDs to CWE-1395 / A06:2021", () => {
    expect(getRuleMetadata("CVE-2024-1234")).toEqual({
      cwe: "CWE-1395",
      owasp: "A06:2021",
      confidence: "high",
    });
    expect(getRuleMetadata("GHSA-abcd-1234-efgh")).toEqual({
      cwe: "CWE-1395",
      owasp: "A06:2021",
      confidence: "high",
    });
    expect(getRuleMetadata("OSV-2024-42")).toEqual({
      cwe: "CWE-1395",
      owasp: "A06:2021",
      confidence: "high",
    });
  });

  it("returns null for empty or unknown rule IDs", () => {
    expect(getRuleMetadata(null)).toBeNull();
    expect(getRuleMetadata(undefined)).toBeNull();
    expect(getRuleMetadata("")).toBeNull();
    expect(getRuleMetadata("unknown-custom-rule")).toBeNull();
  });

  it("formats CWE identifiers into SARIF tags with zero-padding", () => {
    expect(formatCweSarifTag("CWE-89")).toBe("external/cwe/cwe-089");
    expect(formatCweSarifTag("CWE-798")).toBe("external/cwe/cwe-798");
    expect(formatCweSarifTag("CWE-1321")).toBe("external/cwe/cwe-1321");
    expect(formatCweSarifTag("custom")).toBe("external/cwe/custom");
  });
});

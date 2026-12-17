import { computeFindingFingerprint } from "@server/services/scanner/fingerprint";
import { describe, expect, it } from "vitest";

const FINGERPRINT_HEX_24 = /^[0-9a-f]{24}$/;

describe("unit: computeFindingFingerprint", () => {
  it("produces a stable 24-char hex digest independent of line numbers", () => {
    const a = computeFindingFingerprint({
      category: "sast",
      ruleId: "eval-usage",
      file: "src/app.ts",
      title: "Dangerous eval Usage",
      snippet: "const out = eval(req.body.code);",
    });
    const b = computeFindingFingerprint({
      category: "SAST",
      ruleId: "eval-usage",
      file: "SRC/APP.TS",
      title: "Different title fallback shouldn't affect ruleId-based hash",
      snippet: "   const   out   =  eval(req.body.code);  ",
    });

    expect(a).toMatch(FINGERPRINT_HEX_24);
    expect(a).toBe(b);
  });

  it("falls back to normalized title when ruleId is absent", () => {
    const a = computeFindingFingerprint({
      category: "llm",
      ruleId: null,
      file: null,
      title: "Missing Authorization Check",
      snippet: null,
    });
    const b = computeFindingFingerprint({
      category: "llm",
      ruleId: undefined,
      file: "src/other.ts",
      title: "Missing Authorization Check",
      snippet: null,
    });

    expect(a).not.toBe(b);
  });
});

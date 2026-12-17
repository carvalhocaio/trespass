import { describe, expect, it } from "vitest";
import { buildFixPrompt } from "../../app/lib/fix-prompt";
import { SECRET_SNIPPET_PLACEHOLDER } from "../../app/lib/github-issue";

describe("buildFixPrompt", () => {
  it("formats SAST finding context, location, snippet, and remediation", () => {
    const prompt = buildFixPrompt("carvalhocaio/trespass", {
      category: "sast",
      severity: "high",
      title: "Dangerous eval Usage",
      description: "eval executes arbitrary code.",
      file: "src/parser.ts",
      line: 42,
      snippet: "eval(userInput)",
      remediation: "Replace eval with JSON.parse().",
    });

    expect(prompt).toContain(
      "HIGH security finding in `carvalhocaio/trespass`"
    );
    expect(prompt).toContain("`src/parser.ts:42`");
    expect(prompt).toContain("eval(userInput)");
    expect(prompt).toContain("Replace eval with JSON.parse().");
  });

  it("redacts secret snippets so live credentials are never copied", () => {
    const prompt = buildFixPrompt("carvalhocaio/trespass", {
      category: "secret",
      severity: "critical",
      title: "Stripe Secret Key exposed",
      description: "Hardcoded Stripe key.",
      file: "src/billing.ts",
      line: 9,
      snippet: "const key = 'sk_live_super_secret_123456';",
      remediation: "Use environment variables and rotate the key.",
    });

    expect(prompt).not.toContain("sk_live_super_secret_123456");
    expect(prompt).toContain(SECRET_SNIPPET_PLACEHOLDER);
    expect(prompt).toContain("rotate/revoke");
  });

  it("handles findings without file, line, snippet, or remediation", () => {
    const prompt = buildFixPrompt("carvalhocaio/trespass", {
      category: "dependency",
      severity: "medium",
      title: "Vulnerable package",
      description: "Upgrade lodash.",
      file: null,
      line: null,
      snippet: null,
      remediation: null,
    });

    expect(prompt).toContain("`Repository-level`");
    expect(prompt).toContain("Apply the safest minimal fix");
  });
});

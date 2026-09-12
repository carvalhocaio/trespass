import { describe, expect, it } from "vitest";
import type {
  IssueFinding,
  IssueFindingCategory,
} from "../../app/lib/github-issue";
import {
  buildIssueBody,
  buildIssueUrl,
  findingContainsSecret,
  redactIssueSnippet,
  SECRET_SNIPPET_PLACEHOLDER,
} from "../../app/lib/github-issue";

// Built at runtime so no PAT-shaped literal is committed to this repo (the
// scanner and GitHub secret scanning both flag literal fixtures).
const FAKE_TOKEN = `ghp_${"a1B2c3D4e5".repeat(3)}f6G7h8`;
const FAKE_SECRET_SNIPPET = `const GITHUB_TOKEN = "${FAKE_TOKEN}";`;

const ISSUE_FOOTER =
  "*Reported by [Trespass](https://github.com/carvalhocaio/trespass) " +
  "security scanner*";

const SECRET_SNIPPET_NOTE =
  "The matched line was redacted by Trespass because it contains a live " +
  "credential. Look it up in the Trespass scan result — never paste it here.";

function makeFinding(overrides: Partial<IssueFinding> = {}): IssueFinding {
  return {
    category: "secret",
    description: "A hardcoded GitHub token was committed to the repository.",
    file: "src/config.ts",
    line: 42,
    remediation: "Revoke the token and load it from an environment variable.",
    severity: "critical",
    snippet: FAKE_SECRET_SNIPPET,
    title: "Hardcoded GitHub personal access token",
    ...overrides,
  };
}

describe("findingContainsSecret", () => {
  it("is true for a secret-category finding", () => {
    expect(findingContainsSecret(makeFinding())).toBe(true);
  });

  it.each<IssueFindingCategory>([
    "dependency",
    "sast",
    "llm",
  ])("is false for a %s finding", (category) => {
    expect(findingContainsSecret(makeFinding({ category }))).toBe(false);
  });
});

describe("redactIssueSnippet", () => {
  it("replaces a secret snippet with the placeholder", () => {
    expect(redactIssueSnippet(makeFinding())).toBe(SECRET_SNIPPET_PLACEHOLDER);
  });

  it("keeps the snippet verbatim for a non-secret finding", () => {
    const finding = makeFinding({
      category: "sast",
      snippet: "eval(userInput)",
    });
    expect(redactIssueSnippet(finding)).toBe("eval(userInput)");
  });

  it("returns null when the snippet is null", () => {
    expect(redactIssueSnippet(makeFinding({ snippet: null }))).toBeNull();
  });

  it("returns null when the snippet is an empty string", () => {
    expect(redactIssueSnippet(makeFinding({ snippet: "" }))).toBeNull();
  });
});

describe("buildIssueBody — secret redaction", () => {
  it("never emits the raw credential anywhere in the body", () => {
    const body = buildIssueBody(makeFinding());

    expect(body).not.toContain(FAKE_TOKEN);
    expect(body).not.toContain(FAKE_SECRET_SNIPPET);
    expect(body).toContain(SECRET_SNIPPET_PLACEHOLDER);
  });

  it("renders the complete redacted body for a secret finding", () => {
    const finding = makeFinding();

    expect(buildIssueBody(finding)).toBe(
      [
        `## 🔒 Security Finding: ${finding.title}`,
        "",
        "**Severity:** `CRITICAL`  ",
        "**Category:** secret  ",
        "**File:** `src/config.ts:42`",
        "",
        "### Description",
        finding.description,
        "",
        "### Code",
        "```",
        SECRET_SNIPPET_PLACEHOLDER,
        "```",
        "",
        `> ${SECRET_SNIPPET_NOTE}`,
        "",
        "### Remediation",
        finding.remediation,
        "",
        "---",
        ISSUE_FOOTER,
      ].join("\n")
    );
  });

  it("redacts a multi-line secret snippet entirely", () => {
    const secondToken = `ghp_${"z9Y8x7W6v5".repeat(3)}u4T3s2`;
    const body = buildIssueBody(
      makeFinding({
        snippet: [
          "// credentials",
          `const a = "${FAKE_TOKEN}";`,
          `const b = "${secondToken}";`,
        ].join("\n"),
      })
    );

    expect(body).not.toContain(FAKE_TOKEN);
    expect(body).not.toContain(secondToken);
    expect(body).not.toContain("// credentials");
    expect(body).toContain(SECRET_SNIPPET_PLACEHOLDER);
  });

  it("omits the Code section when a secret finding has no snippet", () => {
    const body = buildIssueBody(makeFinding({ snippet: null }));

    expect(body).not.toContain("### Code");
    expect(body).not.toContain(SECRET_SNIPPET_PLACEHOLDER);
    expect(body).not.toContain(SECRET_SNIPPET_NOTE);
  });

  it("omits the Code section when the snippet is undefined", () => {
    const finding = {
      ...makeFinding(),
      snippet: undefined,
    } as unknown as IssueFinding;

    expect(buildIssueBody(finding)).not.toContain("### Code");
  });
});

describe("buildIssueBody — non-secret findings", () => {
  it.each<IssueFindingCategory>([
    "dependency",
    "sast",
    "llm",
  ])("keeps the snippet for a %s finding", (category) => {
    const snippet = 'child_process.exec("ls " + req.query.dir)';
    const body = buildIssueBody(makeFinding({ category, snippet }));

    expect(body).toContain(snippet);
    expect(body).not.toContain(SECRET_SNIPPET_PLACEHOLDER);
    expect(body).not.toContain(SECRET_SNIPPET_NOTE);
  });

  it("preserves a multi-line snippet verbatim inside the fence", () => {
    const snippet = ["function run(cmd) {", "  exec(cmd);", "}"].join("\n");
    const body = buildIssueBody(makeFinding({ category: "sast", snippet }));

    expect(body).toContain(["```", snippet, "```"].join("\n"));
  });

  it("falls back to a default remediation when none is provided", () => {
    const body = buildIssueBody(
      makeFinding({ category: "llm", remediation: null })
    );

    expect(body).toContain("### Remediation\nSee finding description.");
  });

  it("omits the File line when the finding has no file", () => {
    const body = buildIssueBody(
      makeFinding({ category: "sast", file: null, line: null })
    );

    expect(body).not.toContain("**File:**");
  });

  it("omits the line suffix when only the file is known", () => {
    const body = buildIssueBody(
      makeFinding({ category: "sast", file: "src/a.ts", line: null })
    );

    expect(body).toContain("**File:** `src/a.ts`");
  });
});

describe("buildIssueUrl", () => {
  it("never carries the raw credential in the URL", () => {
    const url = buildIssueUrl(makeFinding(), "acme/api", "Fix the token");

    // Assert on the full serialized URL, not just the decoded body, so an
    // encoded fragment of the credential anywhere would still fail.
    expect(url).not.toContain(FAKE_TOKEN);
    expect(url).not.toContain(encodeURIComponent(FAKE_TOKEN));

    const parsed = new URL(url);
    const body = parsed.searchParams.get("body") ?? "";
    expect(body).not.toContain(FAKE_TOKEN);
    expect(body).toContain(SECRET_SNIPPET_PLACEHOLDER);
  });

  it("targets the new-issue endpoint of the given repository", () => {
    const parsed = new URL(
      buildIssueUrl(makeFinding(), "acme/api", "Fix the token")
    );

    expect(parsed.origin).toBe("https://github.com");
    expect(parsed.pathname).toBe("/acme/api/issues/new");
    expect(parsed.searchParams.get("title")).toBe("Fix the token");
  });

  it("carries the exact issue body as the body parameter", () => {
    const finding = makeFinding();
    const parsed = new URL(buildIssueUrl(finding, "acme/api", "t"));

    expect(parsed.searchParams.get("body")).toBe(buildIssueBody(finding));
  });

  it("keeps the snippet in the URL for a non-secret finding", () => {
    const snippet = "eval(userInput)";
    const parsed = new URL(
      buildIssueUrl(makeFinding({ category: "sast", snippet }), "acme/api", "t")
    );

    expect(parsed.searchParams.get("body")).toContain(snippet);
  });
});

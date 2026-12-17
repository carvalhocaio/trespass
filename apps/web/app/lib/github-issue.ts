/**
 * Builds the "Open GitHub Issue" link for a finding.
 *
 * Issues created from here are published on a public repository, so anything
 * placed in the body must be safe to disclose. Secret findings carry the raw
 * source line that matched the detector — including the live credential — and
 * are therefore never allowed to reach the issue body.
 */

export type IssueFindingCategory =
  | "secret"
  | "dependency"
  | "sast"
  | "ai"
  | "llm";

export interface IssueFinding {
  category: IssueFindingCategory;
  description: string;
  file: string | null;
  line: number | null;
  remediation: string | null;
  severity: string;
  snippet: string | null;
  title: string;
}

/** Written to the issue body in place of a snippet that may hold a secret. */
export const SECRET_SNIPPET_PLACEHOLDER = "[SECRET_REDACTED]";

const SECRET_SNIPPET_NOTE =
  "The matched line was redacted by Trespass because it contains a live " +
  "credential. Look it up in the Trespass scan result — never paste it here.";

const ISSUE_FOOTER =
  "*Reported by [Trespass](https://github.com/carvalhocaio/trespass) " +
  "security scanner*";

/** True when publishing this finding as-is would disclose a credential. */
export function findingContainsSecret(finding: IssueFinding): boolean {
  return finding.category === "secret";
}

/**
 * Returns the snippet that is safe to publish: the original one for every
 * category except `secret`, which is replaced by a placeholder.
 */
export function redactIssueSnippet(finding: IssueFinding): string | null {
  if (!finding.snippet) {
    return null;
  }
  if (findingContainsSecret(finding)) {
    return SECRET_SNIPPET_PLACEHOLDER;
  }
  return finding.snippet;
}

function buildLocationLine(finding: IssueFinding): string | null {
  if (!finding.file) {
    return null;
  }
  const suffix = finding.line ? `:${finding.line}` : "";
  return `**File:** \`${finding.file}${suffix}\``;
}

function buildSnippetLines(finding: IssueFinding): string[] {
  const snippet = redactIssueSnippet(finding);
  if (!snippet) {
    return [];
  }
  const lines = ["", "### Code", "```", snippet, "```"];
  if (findingContainsSecret(finding)) {
    lines.push("", `> ${SECRET_SNIPPET_NOTE}`);
  }
  return lines;
}

/** Markdown body of the issue, with secret snippets already redacted. */
export function buildIssueBody(finding: IssueFinding): string {
  const lines: (string | null)[] = [
    `## 🔒 Security Finding: ${finding.title}`,
    "",
    `**Severity:** \`${finding.severity.toUpperCase()}\`  `,
    `**Category:** ${finding.category}  `,
    buildLocationLine(finding),
    "",
    "### Description",
    finding.description,
    ...buildSnippetLines(finding),
    "",
    "### Remediation",
    finding.remediation ?? "See finding description.",
    "",
    "---",
    ISSUE_FOOTER,
  ];

  return lines.filter((line) => line !== null).join("\n");
}

/** GitHub "new issue" URL pre-filled with the finding, safe to publish. */
export function buildIssueUrl(
  finding: IssueFinding,
  repoFullName: string,
  title: string
): string {
  const params = new URLSearchParams({
    title,
    body: buildIssueBody(finding),
  });
  return `https://github.com/${repoFullName}/issues/new?${params.toString()}`;
}

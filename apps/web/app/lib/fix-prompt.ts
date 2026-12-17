import {
  findingContainsSecret,
  type IssueFinding,
  redactIssueSnippet,
} from "./github-issue";

export type FixPromptFinding = IssueFinding;

/**
 * Builds a structured Markdown prompt ready to paste into an AI coding agent.
 * Secret snippets are always redacted via {@link redactIssueSnippet} so live
 * credentials never leave the UI into external prompt histories.
 */
export function buildFixPrompt(
  repoFullName: string,
  finding: FixPromptFinding
): string {
  const location = finding.file
    ? `${finding.file}${finding.line ? `:${finding.line}` : ""}`
    : "Repository-level";

  const lines: string[] = [
    `Fix the following ${finding.severity.toUpperCase()} security finding in \`${repoFullName}\`:`,
    "",
    `- **Title:** ${finding.title}`,
    `- **Category:** ${finding.category}`,
    `- **Location:** \`${location}\``,
    "",
    "### Context",
    finding.description,
  ];

  const safeSnippet = redactIssueSnippet(finding);
  if (safeSnippet) {
    lines.push("", "### Affected Code", "```", safeSnippet, "```");
    if (findingContainsSecret(finding)) {
      lines.push(
        "",
        "> Note: The matched secret value was redacted. Inspect the line locally and rotate/revoke the exposed credential."
      );
    }
  }

  lines.push(
    "",
    "### Recommended Remediation",
    finding.remediation ?? "Apply the safest minimal fix for this issue.",
    "",
    "Please implement the minimal safe fix, preserve existing behavior, and add or update tests if appropriate."
  );

  return lines.join("\n");
}

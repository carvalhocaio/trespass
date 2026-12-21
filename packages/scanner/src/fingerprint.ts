import { createHash } from "node:crypto";

export interface FingerprintInput {
  category: string;
  file?: string | null;
  ruleId?: string | null;
  snippet?: string | null;
  title: string;
}

const WHITESPACE_RUN = /\s+/g;

/**
 * Normalizes a finding's stable attributes into a line-independent SHA-256
 * fingerprint (24 hex chars) so triage states and scan-to-scan diffs survive
 * routine line shifts in edited files.
 */
export function computeFindingFingerprint(input: FingerprintInput): string {
  const category = input.category.trim().toLowerCase();
  const ruleKey = (input.ruleId?.trim() || input.title.trim()).toLowerCase();
  const filePath = (input.file?.trim() ?? "").toLowerCase();
  const normalizedSnippet = (input.snippet ?? "")
    .trim()
    .replace(WHITESPACE_RUN, " ");

  const payload = [category, ruleKey, filePath, normalizedSnippet].join("\0");
  return createHash("sha256").update(payload).digest("hex").slice(0, 24);
}

/** Placeholder substituted for any value that looks like a credential. */
export const REDACTED = "[redacted]";

// Matches secret shapes that could end up interpolated into an error message,
// a stack trace, or a log line (GitHub PATs, the 64-char hex AES key, JWTs).
const SECRET_PATTERNS = [
  /gh[pousr]_[A-Za-z0-9]{36,}/g,
  /github_pat_[A-Za-z0-9_]{22,}/g,
  /\b[a-f0-9]{64}\b/gi,
  /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
];

/**
 * Replaces every secret-shaped substring with {@link REDACTED}. Used as the
 * last line of defense before a message is persisted, logged, or shipped to
 * an external service.
 */
export function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce(
    (acc, pattern) => acc.replace(pattern, REDACTED),
    text
  );
}

/**
 * Describes an arbitrary thrown value as a message that is safe to persist or
 * log. The single entry point for turning a caught error into text, so the
 * redaction can never be forgotten at a call site.
 */
export function toRedactedMessage(err: unknown): string {
  return redactSecrets(err instanceof Error ? err.message : String(err));
}

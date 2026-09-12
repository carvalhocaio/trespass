/**
 * Lines longer than this are truncated before regex scanning, to prevent
 * ReDoS and pathological backtracking on minified or generated files.
 */
export const MAX_LINE_LENGTH = 10_000;

/** Returns the line capped at {@link MAX_LINE_LENGTH} characters. */
export function truncateLine(line: string): string {
  return line.length > MAX_LINE_LENGTH ? line.slice(0, MAX_LINE_LENGTH) : line;
}

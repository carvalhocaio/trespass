/**
 * Matches paths that belong to a test suite, either by a test directory
 * segment (`tests/`, `test/`, `__tests__/`, `__test__/`, `spec/` anywhere in
 * the path, including at the start) or by a test filename suffix
 * (`.test.ts`, `.spec.ts` and their `.js/.jsx/.tsx/.cjs/.mjs` variants).
 */
const TEST_FILE_RE =
  /(^|\/)(tests?|__tests?__|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$/i;

/** Reports whether the given file path belongs to a test suite. */
export function isTestFile(filePath: string): boolean {
  return TEST_FILE_RE.test(filePath);
}

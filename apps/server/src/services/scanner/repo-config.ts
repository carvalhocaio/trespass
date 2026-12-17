export type MinSeverityLevel = "critical" | "high" | "medium" | "low" | "info";

export interface RepoScanConfig {
  ignorePaths: string[];
  ignoreRules: Set<string>;
  minSeverity: MinSeverityLevel;
}

export const DEFAULT_REPO_CONFIG: RepoScanConfig = {
  ignorePaths: [],
  ignoreRules: new Set<string>(),
  minSeverity: "info",
};

export const REPO_CONFIG_FILES = new Set([".trespass.yml", ".trespass.yaml"]);

const SEVERITY_RANK: Record<MinSeverityLevel, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

const VALID_SEVERITIES = new Set<MinSeverityLevel>([
  "critical",
  "high",
  "medium",
  "low",
  "info",
]);

const COMMENT_STRIP_REGEX = /(?:^|\s)#.*$/;
const INLINE_LIST_REGEX = /^\[(.*)\]$/;
const KEY_VALUE_REGEX = /^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/;
const LEADING_SLASHES = /^\/+/;
const INLINE_IGNORE_REGEX =
  /trespass-ignore(?:-next-line)?(?:\s*:\s*([a-zA-Z0-9_,\s-]+))?/i;
const RULE_SPLIT_REGEX = /[,\s]+/;
const COMMENT_PREFIX_REGEX = /^(?:\/\/|#|\/\*|\*)/;
const MAX_IGNORE_PATHS = 100;
const MAX_GLOB_LENGTH = 200;

export function isRepoConfigFile(filePath: string): boolean {
  const normalized = filePath.replace(LEADING_SLASHES, "").toLowerCase();
  return REPO_CONFIG_FILES.has(normalized);
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function stripYamlComment(line: string): string {
  return line.replace(COMMENT_STRIP_REGEX, "").trim();
}

function parseInlineArray(rawValue: string): string[] | null {
  const match = INLINE_LIST_REGEX.exec(rawValue.trim());
  if (!match) {
    return null;
  }
  const inner = match[1] ?? "";
  if (inner.trim().length === 0) {
    return [];
  }
  return inner
    .split(",")
    .map((entry) => unquote(entry))
    .filter((entry) => entry.length > 0);
}

function addListValues(
  targetKey: "ignore_paths" | "ignore_rules" | null,
  values: string[],
  ignorePaths: string[],
  ignoreRules: Set<string>
): void {
  for (const val of values) {
    if (
      targetKey === "ignore_paths" &&
      ignorePaths.length < MAX_IGNORE_PATHS &&
      val.length <= MAX_GLOB_LENGTH
    ) {
      ignorePaths.push(val);
    } else if (targetKey === "ignore_rules") {
      ignoreRules.add(val.toLowerCase());
    }
  }
}

function parseListKey(key: string): "ignore_paths" | "ignore_rules" | null {
  if (key === "ignore_paths") {
    return "ignore_paths";
  }
  if (key === "ignore_rules") {
    return "ignore_rules";
  }
  return null;
}

function assignListField(
  listKey: "ignore_paths" | "ignore_rules",
  rawVal: string,
  ignorePaths: string[],
  ignoreRules: Set<string>
): "ignore_paths" | "ignore_rules" | null {
  if (rawVal.trim().length === 0) {
    return listKey;
  }
  const inlineValues = parseInlineArray(rawVal);
  if (inlineValues) {
    addListValues(listKey, inlineValues, ignorePaths, ignoreRules);
    return null;
  }
  const single = unquote(rawVal);
  if (single) {
    addListValues(listKey, [single], ignorePaths, ignoreRules);
  }
  return listKey;
}

interface ParseState {
  activeListKey: "ignore_paths" | "ignore_rules" | null;
  ignorePaths: string[];
  ignoreRules: Set<string>;
  minSeverity: MinSeverityLevel;
  warning: string | null;
}

function applyYamlKeyValue(state: ParseState, cleaned: string): void {
  const kvMatch = KEY_VALUE_REGEX.exec(cleaned);
  if (!kvMatch) {
    state.activeListKey = null;
    return;
  }

  const key = (kvMatch[1] ?? "").toLowerCase();
  const rawVal = kvMatch[2] ?? "";

  if (key === "min_severity") {
    state.activeListKey = null;
    const candidate = unquote(rawVal).toLowerCase() as MinSeverityLevel;
    if (VALID_SEVERITIES.has(candidate)) {
      state.minSeverity = candidate;
    } else if (candidate.length > 0) {
      state.warning = `Unknown min_severity "${candidate}" in .trespass.yml — defaulting to info`;
    }
    return;
  }

  const listKey = parseListKey(key);
  state.activeListKey = listKey
    ? assignListField(listKey, rawVal, state.ignorePaths, state.ignoreRules)
    : null;
}

/**
 * Parses a repository `.trespass.yml` / `.trespass.yaml` file using a safe,
 * bounded subset parser (`ignore_paths`, `ignore_rules`, `min_severity`).
 */
export function parseRepoConfig(yamlContent: string): {
  config: RepoScanConfig;
  warning: string | null;
} {
  const state: ParseState = {
    ignorePaths: [],
    ignoreRules: new Set<string>(),
    minSeverity: "info",
    warning: null,
    activeListKey: null,
  };

  for (const rawLine of yamlContent.split("\n")) {
    const cleaned = stripYamlComment(rawLine);
    if (!cleaned) {
      continue;
    }
    if (cleaned.startsWith("-")) {
      const item = unquote(cleaned.slice(1));
      if (item && state.activeListKey) {
        addListValues(
          state.activeListKey,
          [item],
          state.ignorePaths,
          state.ignoreRules
        );
      }
      continue;
    }
    applyYamlKeyValue(state, cleaned);
  }

  return {
    config: {
      ignorePaths: state.ignorePaths,
      ignoreRules: state.ignoreRules,
      minSeverity: state.minSeverity,
    },
    warning: state.warning,
  };
}

type GlobToken =
  | { kind: "globstar" }
  | { kind: "globstar_dir" }
  | { kind: "lit"; char: string }
  | { kind: "qmark" }
  | { kind: "star" };

function pushCollapsedToken(tokens: GlobToken[], token: GlobToken): void {
  const prevKind = tokens.at(-1)?.kind;
  const collapsible =
    token.kind === "globstar_dir" ||
    token.kind === "globstar" ||
    token.kind === "star";
  if (collapsible && prevKind === token.kind) {
    return;
  }
  tokens.push(token);
}

function tokenizeGlob(glob: string): GlobToken[] {
  const tokens: GlobToken[] = [];
  let i = 0;
  while (i < glob.length) {
    const ch = glob[i] ?? "";
    if (ch === "*" && glob[i + 1] === "*") {
      const isDir = glob[i + 2] === "/";
      pushCollapsedToken(tokens, {
        kind: isDir ? "globstar_dir" : "globstar",
      });
      i += isDir ? 3 : 2;
      continue;
    }
    if (ch === "*") {
      pushCollapsedToken(tokens, { kind: "star" });
      i++;
      continue;
    }
    pushCollapsedToken(
      tokens,
      ch === "?" ? { kind: "qmark" } : { kind: "lit", char: ch }
    );
    i++;
  }
  return tokens;
}

function stepSingleChar(
  dp: boolean[],
  path: string,
  matchesChar: (ch: string) => boolean
): boolean[] {
  const next = new Array<boolean>(path.length + 1).fill(false);
  for (let j = 0; j < path.length; j++) {
    if (dp[j] && matchesChar(path[j] ?? "")) {
      next[j + 1] = true;
    }
  }
  return next;
}

function stepWildcard(
  kind: "globstar" | "globstar_dir" | "star",
  dp: boolean[],
  path: string
): boolean[] {
  const n = path.length;
  const next = new Array<boolean>(n + 1).fill(false);
  let active = false;

  for (let j = 0; j <= n; j++) {
    if (dp[j]) {
      active = true;
    }
    if (!active) {
      continue;
    }
    if (kind === "globstar_dir") {
      if (dp[j]) {
        next[j] = true;
      }
      if (j < n && path[j] === "/") {
        next[j + 1] = true;
      }
      continue;
    }
    next[j] = true;
    if (kind === "star" && j < n && path[j] === "/") {
      active = false;
    }
  }
  return next;
}

function stepGlobToken(
  token: GlobToken,
  dp: boolean[],
  path: string
): boolean[] {
  if (token.kind === "lit") {
    return stepSingleChar(dp, path, (ch) => ch === token.char);
  }
  if (token.kind === "qmark") {
    return stepSingleChar(dp, path, (ch) => ch !== "/");
  }
  return stepWildcard(token.kind, dp, path);
}

/**
 * Checks whether a repository-relative path matches a `.trespass.yml` glob
 * using linear DP transitions (immune to catastrophic backtracking / ReDoS).
 */
export function matchesGlob(filePath: string, pattern: string): boolean {
  const trimmed = pattern.trim().replace(LEADING_SLASHES, "");
  if (!trimmed || trimmed.length > MAX_GLOB_LENGTH) {
    return false;
  }
  const normalizedPath = filePath.replace(LEADING_SLASHES, "");
  const effectivePattern = trimmed.endsWith("/") ? `${trimmed}**` : trimmed;
  const tokens = tokenizeGlob(effectivePattern);

  let dp = new Array<boolean>(normalizedPath.length + 1).fill(false);
  dp[0] = true;
  for (const token of tokens) {
    dp = stepGlobToken(token, dp, normalizedPath);
  }
  return dp[normalizedPath.length] ?? false;
}

export function shouldIgnorePath(
  filePath: string,
  config: RepoScanConfig
): boolean {
  return config.ignorePaths.some((pattern) => matchesGlob(filePath, pattern));
}

export function meetsMinSeverity(
  severity: MinSeverityLevel,
  minSeverity: MinSeverityLevel
): boolean {
  return SEVERITY_RANK[severity] >= SEVERITY_RANK[minSeverity];
}

export interface InlineIgnoreDirective {
  all: boolean;
  rules: Set<string>;
}

function parseIgnoreFromLine(line: string): InlineIgnoreDirective | null {
  const match = INLINE_IGNORE_REGEX.exec(line);
  if (!match) {
    return null;
  }
  const ruleList = (match[1] ?? "").trim();
  if (!ruleList) {
    return { all: true, rules: new Set<string>() };
  }
  const rules = new Set(
    ruleList
      .split(RULE_SPLIT_REGEX)
      .map((r) => r.trim().toLowerCase())
      .filter((r) => r.length > 0)
  );
  if (rules.size === 0) {
    return { all: true, rules };
  }
  return { all: false, rules };
}

/**
 * Checks whether the current source line is suppressed by an inline
 * `trespass-ignore` directive on the same line or a comment-only previous line.
 */
export function extractInlineIgnore(
  line: string,
  prevLine?: string
): InlineIgnoreDirective | null {
  const current = parseIgnoreFromLine(line);
  if (current) {
    return current;
  }
  if (prevLine && COMMENT_PREFIX_REGEX.test(prevLine.trimStart())) {
    return parseIgnoreFromLine(prevLine);
  }
  return null;
}

export function isSuppressedByInline(
  directive: InlineIgnoreDirective | null,
  ruleId?: string | null
): boolean {
  if (!directive) {
    return false;
  }
  if (directive.all) {
    return true;
  }
  if (!ruleId) {
    return false;
  }
  return directive.rules.has(ruleId.toLowerCase());
}

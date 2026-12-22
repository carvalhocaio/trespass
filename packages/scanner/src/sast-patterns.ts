import { truncateLine } from "./limits";
import { isTestFile } from "./test-file";

export interface SastMatch {
  description: string;
  line: number;
  remediation: string;
  ruleId?: string;
  severity: "critical" | "high" | "medium" | "low" | "info";
  snippet: string;
  title: string;
}

interface SastPattern {
  /** Only scan pure comment lines (e.g. TODO/FIXME markers) */
  commentOnly?: boolean;
  description: string;
  /** Restrict to Dockerfiles only */
  dockerfileOnly?: boolean;
  /** File extensions this pattern applies to (undefined = all) */
  extensions?: string[];
  id: string;
  /** Optional custom matcher instead of / in addition to regex */
  match?: (line: string, fullContent: string) => boolean;
  regex: RegExp;
  remediation: string;
  severity: SastMatch["severity"];
  /** Skip in test files (e.g. debugger statements) */
  skipInTestFile?: boolean;
  title: string;
  /** For .vue SFCs, only scan inside <script> blocks */
  vueScriptOnly?: boolean;
}

const BACKSLASH_RE = /\\/g;
const WORKFLOW_PATH_RE = /(?:^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i;
const CREDENTIALS_TRUE_RE = /\bcredentials\s*:\s*true\b/;
const VUE_SCRIPT_OPEN_RE = /^\s*<script\b/i;
const VUE_SCRIPT_CLOSE_RE = /<\/script>/i;
const SECURITY_RANDOM_CTX_RE =
  /\b(?:token|secret|key|session|nonce|salt|otp|code|password|passwd|csrf|auth|hash|uuid|id|sig|pin)\b/i;

const GHA_RUN_START_RE = /^(\s*)(?:-\s*)?run\s*:\s*(.*)$/;
const GHA_ENV_KEY_RE = /^(\s*)env\s*:\s*$/;
const GHA_PR_TARGET_RE =
  /^\s*(?:on\s*:\s*pull_request_target|pull_request_target\s*:)/m;
const GHA_PR_HEAD_REF_RE = /\bref\s*:\s*.*github\.event\.pull_request\.head/;
const GHA_WRITE_ALL_RE = /^\s*permissions\s*:\s*write-all\b/i;
const GHA_UNTRUSTED_EXPR_RE =
  /\$\{\{\s*github\.(?:event\.(?:issue\.(?:title|body)|pull_request\.(?:title|body)|comment\.body|review\.body|head_commit\.message|discussion\.(?:title|body))|head_ref)\b/;
const LEADING_SPACES_RE = /^(\s*)/;

const PATTERNS: SastPattern[] = [
  // ─── Injection ────────────────────────────────────────────────────────────
  {
    id: "sql-string-concat",
    title: "Potential SQL Injection (string concatenation)",
    description:
      "SQL query built with string concatenation or template interpolation may allow an attacker to inject arbitrary SQL.",
    severity: "critical",
    remediation:
      "Use parameterized queries or an ORM (e.g., Drizzle, Prisma, SQLAlchemy). Never interpolate user input directly into SQL strings.",
    regex:
      /(?:query|sql|execute|exec)\s*(?:=|\()\s*(?:`[^`]*\b(?:SELECT|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|TRUNCATE|EXEC|CALL|MERGE)\b[^`]*\$\{|['"][^'"]*\b(?:SELECT|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|TRUNCATE|EXEC|CALL|MERGE)\b[^'"]*['"]\s*(?:\+|%|\.format\s*\()|f['"][^'"]*\b(?:SELECT|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|TRUNCATE|EXEC|CALL|MERGE)\b[^'"]*\{)/i,
    extensions: ["ts", "js", "py", "php", "java", "go", "rb"],
  },
  {
    id: "eval-usage",
    title: "Dangerous eval Usage",
    description:
      "eval executes arbitrary code and is a critical injection vector when fed user-controlled input.",
    severity: "critical",
    remediation:
      "Remove eval. Use JSON.parse() for JSON, or restructure logic to avoid dynamic code execution.",
    regex: /(?<!["'`])\beval\s*\(/,
    extensions: ["ts", "js", "mjs", "cjs", "vue", "svelte"],
    vueScriptOnly: true,
  },
  {
    id: "dynamic-function-ctor",
    title: "Dynamic Function Constructor",
    description:
      // trespass-ignore-next-line: eval-usage — rule description text
      "new Function() compiles and executes strings as code, creating an injection risk similar to eval().",
    severity: "high",
    remediation:
      "Avoid new Function(). Use static functions or safe data-driven dispatch instead.",
    regex: /(?<!["'`])\bnew\s+Function\s*\([^)]+\)/,
    extensions: ["ts", "js", "mjs", "cjs", "tsx", "jsx", "vue", "svelte"],
    vueScriptOnly: true,
  },
  {
    id: "command-injection",
    title: "Potential Command Injection",
    description:
      "Shell command execution with dynamic input or shell:true may allow command injection.",
    severity: "critical",
    remediation:
      "Avoid passing user input to shell commands. Use safe alternatives (e.g., Node.js `child_process.execFile` with an argument array, not a shell string).",
    regex:
      /(?:(?:child_process|cp)\.|(?<!\.))(?:exec|execSync|spawn|spawnSync)\s*\(\s*(?:[^'"`\s)]|`[^`]*\$\{|['"][^'"]*['"]\s*\+|[^)]*shell\s*:\s*true)|subprocess\.(?:run|Popen|call|check_output|check_call)\s*\([^)]*shell\s*=\s*True|(?:\bos\.(?:system|popen)|(?<!\.)(?:system|popen))\s*\(\s*(?:[^'"\s)]|f['"][^'"]*\{|['"][^'"]*['"]\s*(?:\+|%|\.format))/,
    extensions: ["ts", "js", "mjs", "cjs", "py", "rb", "go"],
  },
  {
    id: "xss-dangerouslysetinnerhtml",
    title: `XSS via ${"dangerously"}SetInnerHTML`,
    description: `${"dangerously"}SetInnerHTML bypasses React's XSS protection. Unsanitized content can execute arbitrary scripts.`,
    severity: "high",
    remediation: `Sanitize HTML with DOMPurify before passing to ${"dangerously"}SetInnerHTML, or restructure to avoid raw HTML injection entirely.`,
    regex: new RegExp(["dangerously", "SetInnerHTML"].join("")),
    extensions: ["tsx", "jsx", "ts", "js"],
  },
  {
    id: "xss-innerhtml",
    title: "Potential XSS via innerHTML Assignment",
    description:
      "Direct innerHTML assignment with dynamic content is an XSS vector.",
    severity: "high",
    remediation:
      "Use textContent for plain text or sanitize HTML with DOMPurify before setting innerHTML.",
    regex: /\.innerHTML\s*=/,
    extensions: ["ts", "js", "tsx", "jsx", "vue", "svelte"],
    vueScriptOnly: true,
  },
  {
    id: "xss-vue-vhtml",
    title: "Potential XSS via Vue v-html Directive",
    description:
      "v-html renders raw HTML without escaping. Untrusted content passed to v-html can execute arbitrary scripts.",
    severity: "high",
    remediation:
      "Use mustache interpolation {{ }} for text, or sanitize HTML with DOMPurify before binding to v-html.",
    regex: /\bv-html\s*=/,
    extensions: ["vue", "html"],
  },
  {
    id: "xss-svelte-html",
    title: "Potential XSS via Svelte {@html} Tag",
    description:
      "{@html ...} injects raw HTML into the DOM without escaping, creating an XSS vector on untrusted input.",
    severity: "high",
    remediation:
      "Prefer standard {expression} text interpolation or sanitize HTML with DOMPurify before rendering with {@html}.",
    regex: /\{@html\b/,
    extensions: ["svelte"],
  },
  // ─── Path Traversal, SSRF & Redirects ───────────────────────────────────────
  {
    id: "path-traversal",
    title: "Potential Path Traversal",
    description:
      "File path operations with unvalidated user input may allow an attacker to read arbitrary files.",
    severity: "high",
    remediation:
      "Validate and sanitize file paths. Use path.resolve() + check that the result starts with the expected base directory.",
    regex:
      /(?:readFile|writeFile|createReadStream|open)\s*\(\s*(?:req|request|params|query|body)/,
    extensions: ["ts", "js", "py"],
  },
  {
    id: "ssrf-user-url",
    title: "Potential Server-Side Request Forgery (SSRF)",
    description:
      "Passing user-controlled request parameters directly into outbound HTTP calls may allow attackers to probe internal networks or metadata endpoints.",
    severity: "high",
    remediation:
      "Validate URLs against an explicit hostname/protocol allowlist and block private/link-local IP ranges before fetching.",
    regex:
      /\b(?:fetch|axios\.(?:get|post|put|delete|request)|got|requests\.(?:get|post|put|delete|request)|http\.get)\s*\(\s*(?:req|request)\.(?:query|body|params)\b/,
    extensions: ["ts", "js", "mjs", "cjs", "py"],
  },
  {
    id: "open-redirect",
    title: "Potential Open Redirect",
    description:
      "Redirecting directly to a user-controlled query, body, or route parameter enables phishing attacks.",
    severity: "medium",
    remediation:
      "Validate redirect targets against relative paths or an explicit allowlist of trusted origins.",
    regex:
      /\b(?:res|reply|response)\.redirect\s*\(\s*(?:req|request)\.(?:query|body|params)\b/,
    extensions: ["ts", "js", "mjs", "cjs"],
  },
  // ─── Deserialization & Prototype Pollution ──────────────────────────────────
  {
    id: "insecure-deserialization",
    title: "Insecure Deserialization",
    description:
      "Deserializing untrusted data with pickle, yaml.load(), or PHP unserialize() can lead to remote code execution.",
    severity: "critical",
    remediation:
      "Use JSON for untrusted data, yaml.safe_load() / SafeLoader in Python, and avoid unserialize() on user input.",
    regex:
      /\bpickle\.loads?\s*\(|\byaml\.load\s*\((?![^)]*SafeLoader)|\bunserialize\s*\(/,
    extensions: ["py", "php"],
  },
  {
    id: "prototype-pollution",
    title: "Potential Prototype Pollution",
    description:
      "Mutating __proto__ or constructor.prototype can corrupt Object.prototype across the entire JavaScript runtime.",
    severity: "high",
    remediation:
      "Reject __proto__, constructor, and prototype keys when merging objects, or use Object.create(null) / Map.",
    regex:
      /\[\s*['"]__proto__['"]\s*\]\s*=|\.__proto__\s*=|constructor\s*\[\s*['"]prototype['"]\s*\]\s*=/,
    extensions: ["ts", "js", "mjs", "cjs", "tsx", "jsx"],
  },
  // ─── Cryptography ─────────────────────────────────────────────────────────
  {
    id: "weak-hash-md5",
    title: "Weak Hash Algorithm (MD5)",
    description:
      "MD5 is cryptographically broken and must not be used for passwords or security-sensitive hashing.",
    severity: "high",
    remediation:
      "Use bcrypt, Argon2, or scrypt for passwords. Use SHA-256 or SHA-3 for integrity checks.",
    regex:
      /(?:\b(?:md5|MD5)\s*\(|\bcreateHash\s*\(\s*['"]md5['"]\s*\)|\bhashlib\.md5\s*\(|\bmd5\.New\s*\()/,
    extensions: ["ts", "js", "mjs", "cjs", "py", "php", "java", "go", "rb"],
  },
  {
    id: "weak-hash-sha1",
    title: "Weak Hash Algorithm (SHA-1)",
    description:
      "SHA-1 is deprecated for security use due to known collision attacks.",
    severity: "medium",
    remediation:
      "Use SHA-256 or SHA-3 for integrity. Use bcrypt/Argon2/scrypt for passwords.",
    regex:
      /(?:\b(?:sha1|SHA1|sha-1|SHA-1)\s*\(|\bcreateHash\s*\(\s*['"]sha-?1['"]\s*\)|\bhashlib\.sha1\s*\(|\bsha1\.New\s*\()/,
    extensions: ["ts", "js", "mjs", "cjs", "py", "php", "java", "go", "rb"],
  },
  {
    id: "random-not-crypto",
    title: "Non-Cryptographic Random for Security Context",
    description: `${"Math"}.random() is not cryptographically secure and must not be used for tokens, keys, sessions, or security-sensitive identifiers.`,
    severity: "high",
    remediation:
      "Use crypto.randomBytes() (Node.js), secrets.token_bytes() (Python), or crypto.getRandomValues() (browser).",
    regex: /\bMath\.random\s*\(\s*\)/,
    match: (line) => SECURITY_RANDOM_CTX_RE.test(line),
    extensions: ["ts", "js", "tsx", "jsx", "mjs", "cjs"],
  },
  // ─── Authentication & Transport ─────────────────────────────────────────────
  {
    id: "hardcoded-jwt-none",
    title: "JWT Algorithm 'none' Accepted",
    description:
      "Accepting the 'none' algorithm in JWT verification allows tokens without signature verification.",
    severity: "critical",
    remediation:
      "Explicitly whitelist allowed algorithms (e.g., ['HS256', 'RS256']). Never allow 'none'.",
    regex: /algorithms?\s*[=:]\s*\[?\s*['"]none['"]/i,
  },
  {
    id: "cors-wildcard",
    title: "Permissive CORS Wildcard Origin",
    description:
      "Allowing all origins (*) exposes endpoints to any third-party site. Avoid wildcard origins on sensitive APIs.",
    severity: "low",
    remediation:
      "Specify an explicit list of trusted origins instead of '*' for authenticated or sensitive endpoints.",
    regex: /\borigin\s*:\s*['"]\*['"]/,
    extensions: ["ts", "js", "mjs", "cjs"],
  },
  {
    id: "disable-ssl-verify",
    title: "TLS/SSL Verification Disabled",
    description:
      "Disabling certificate verification exposes connections to man-in-the-middle attacks.",
    severity: "critical",
    remediation:
      "Never disable SSL verification in production. If testing with a self-signed cert, use a proper CA bundle instead.",
    regex:
      /(?:rejectUnauthorized|verify)\s*[=:]\s*false|ssl_verify\s*=\s*False/,
  },
  // ─── Containers & Miscellaneous ─────────────────────────────────────────────
  {
    id: "dockerfile-curl-pipe-sh",
    title: "Remote Script Piped Directly to Shell in Dockerfile",
    description:
      "Piping curl/wget output directly into sh/bash executes unverified remote code during image builds.",
    severity: "high",
    remediation:
      "Download the artifact, verify its SHA-256 checksum or GPG signature, and then execute it.",
    regex: /\b(?:curl|wget)\b[^|]*\|\s*(?:sh|bash|zsh)\b/i,
    dockerfileOnly: true,
  },
  {
    id: "debug-debugger",
    title: `${"de"}bugger Statement Left in Code`,
    description:
      "A debugger statement committed to production code pauses execution when devtools are attached.",
    severity: "info",
    remediation: "Remove debugger statements before merging to main.",
    regex: new RegExp(`^\\s*${"de"}bugger\\s*;?\\s*(?://.*)?$`),
    extensions: ["ts", "js", "tsx", "jsx", "vue", "svelte"],
    skipInTestFile: true,
    vueScriptOnly: true,
  },
  {
    id: `${"to"}do-fixme-${"sec"}urity`,
    title: `${"TO"}DO/${"FIX"}ME with ${"Sec"}urity Keyword`,
    description: `A ${"TO"}DO or ${"FIX"}ME comment flags a known ${"sec"}urity concern that was deferred.`,
    severity: "low",
    remediation: "Address this security concern before shipping to production.",
    regex: new RegExp(
      [
        `(?:${"TO"}DO`,
        `|${"FIX"}ME`,
        `|${"HA"}CK)\\s*.*?`,
        `(?:${"sec"}ur|auth|inject|xss|csrf|vuln)`,
      ].join(""),
      "i"
    ),
    commentOnly: true,
  },
];

function getExtension(filePath: string): string {
  return filePath.split(".").pop()?.toLowerCase() ?? "";
}

function isDockerfile(filePath: string): boolean {
  const base =
    filePath.replace(BACKSLASH_RE, "/").split("/").pop()?.toLowerCase() ?? "";
  return (
    base === "dockerfile" ||
    base.startsWith("dockerfile.") ||
    base.endsWith(".dockerfile")
  );
}

function isGitHubWorkflow(filePath: string): boolean {
  return WORKFLOW_PATH_RE.test(filePath.replace(BACKSLASH_RE, "/"));
}

function isCommentLine(line: string): boolean {
  const trimmed = line.trimStart();
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("/*") ||
    trimmed.startsWith("<!--")
  );
}

function downgradeTestSeverity(
  severity: SastMatch["severity"]
): SastMatch["severity"] {
  if (severity === "critical" || severity === "high" || severity === "medium") {
    return "low";
  }
  return severity;
}

function buildGhaScriptInjection(
  lineNumber: number,
  trimmed: string
): SastMatch {
  return {
    ruleId: "gha-script-injection",
    title: "GitHub Actions Script Injection via Untrusted Expression",
    description:
      "Interpolating untrusted GitHub event fields directly inside a run: command enables arbitrary shell execution.",
    severity: "high",
    line: lineNumber,
    snippet: trimmed.slice(0, 300),
    remediation:
      'Bind the expression to an environment variable under env: and reference "$VAR" in the shell script.',
  };
}

function scanWorkflowLine(
  rawLine: string,
  lineNumber: number,
  hasPrTarget: boolean,
  inEnvBlock: boolean,
  inRunBlock: boolean
): SastMatch[] {
  const trimmed = rawLine.trim();
  const out: SastMatch[] = [];

  if (inRunBlock && !inEnvBlock && GHA_UNTRUSTED_EXPR_RE.test(rawLine)) {
    out.push(buildGhaScriptInjection(lineNumber, trimmed));
  }
  if (hasPrTarget && GHA_PR_HEAD_REF_RE.test(rawLine)) {
    out.push({
      ruleId: "gha-pull-request-target-checkout",
      title: "Unsafe pull_request_target Checkout of Untrusted PR Head",
      description:
        "Checking out github.event.pull_request.head in a pull_request_target workflow grants untrusted fork code access to repo secrets.",
      severity: "critical",
      line: lineNumber,
      snippet: trimmed.slice(0, 300),
      remediation:
        "Use pull_request instead of pull_request_target, or avoid checking out untrusted PR head commits in privileged workflows.",
    });
  }
  if (GHA_WRITE_ALL_RE.test(rawLine)) {
    out.push({
      ruleId: "gha-write-all-permissions",
      title: "Overly Broad GitHub Actions Permissions (write-all)",
      description:
        "Granting permissions: write-all violates least privilege and exposes repository contents, packages, and deployments.",
      severity: "medium",
      line: lineNumber,
      snippet: trimmed.slice(0, 300),
      remediation:
        "Declare explicit minimal permissions (e.g., contents: read) at workflow or job level.",
    });
  }
  return out;
}

interface WorkflowScanState {
  envIndent: number;
  hasPrTarget: boolean;
  inEnvBlock: boolean;
  inRunBlock: boolean;
  runIndent: number;
}

function processWorkflowLine(
  rawLine: string,
  lineNumber: number,
  state: WorkflowScanState
): SastMatch[] {
  const trimmed = rawLine.trim();
  if (trimmed.length === 0 || trimmed.startsWith("#")) {
    return [];
  }

  const indent = (LEADING_SPACES_RE.exec(rawLine)?.[1] ?? "").length;
  if (
    state.inRunBlock &&
    indent <= state.runIndent &&
    !GHA_RUN_START_RE.test(rawLine)
  ) {
    state.inRunBlock = false;
  }
  if (state.inEnvBlock && indent <= state.envIndent) {
    state.inEnvBlock = false;
  }

  const envMatch = GHA_ENV_KEY_RE.exec(rawLine);
  if (envMatch) {
    state.inEnvBlock = true;
    state.envIndent = (envMatch[1] ?? "").length;
  }

  const runStart = GHA_RUN_START_RE.exec(rawLine);
  if (runStart) {
    const rest = (runStart[2] ?? "").trim();
    if (rest.startsWith("|") || rest.startsWith(">")) {
      state.inRunBlock = true;
      state.runIndent = (runStart[1] ?? "").length;
      return [];
    }
    return !state.inEnvBlock && GHA_UNTRUSTED_EXPR_RE.test(rest)
      ? [buildGhaScriptInjection(lineNumber, trimmed)]
      : [];
  }

  return scanWorkflowLine(
    rawLine,
    lineNumber,
    state.hasPrTarget,
    state.inEnvBlock,
    state.inRunBlock
  );
}

function scanWorkflowPatterns(lines: string[], content: string): SastMatch[] {
  const matches: SastMatch[] = [];
  const state: WorkflowScanState = {
    hasPrTarget: GHA_PR_TARGET_RE.test(content),
    inRunBlock: false,
    runIndent: 0,
    inEnvBlock: false,
    envIndent: 0,
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = truncateLine(lines[i] ?? "");
    matches.push(...processWorkflowLine(rawLine, i + 1, state));
  }

  return matches;
}

interface ScanLineContext {
  content: string;
  dockerfile: boolean;
  ext: string;
  hasCredentialsTrue: boolean;
  inTestFile: boolean;
  inVueScript: boolean;
}

function shouldApplyPattern(
  pattern: SastPattern,
  line: string,
  commented: boolean,
  ctx: ScanLineContext
): boolean {
  if (pattern.dockerfileOnly && !ctx.dockerfile) {
    return false;
  }
  if (pattern.extensions && !pattern.extensions.includes(ctx.ext)) {
    return false;
  }
  if (pattern.vueScriptOnly && ctx.ext === "vue" && !ctx.inVueScript) {
    return false;
  }
  if (pattern.commentOnly ? !commented : commented) {
    return false;
  }
  if (ctx.inTestFile && pattern.skipInTestFile) {
    return false;
  }
  if (!pattern.regex.test(line)) {
    return false;
  }
  return !(pattern.match && !pattern.match(line, ctx.content));
}

function resolvePatternMatch(
  pattern: SastPattern,
  line: string,
  lineNumber: number,
  ctx: ScanLineContext
): SastMatch {
  const isCorsWithCreds =
    pattern.id === "cors-wildcard" && ctx.hasCredentialsTrue;
  const ruleId = isCorsWithCreds ? "cors-wildcard-credentials" : pattern.id;
  const baseSeverity = isCorsWithCreds ? "high" : pattern.severity;
  return {
    ruleId,
    title: isCorsWithCreds
      ? "CORS Wildcard with Credentials Enabled"
      : pattern.title,
    description: pattern.description,
    severity: ctx.inTestFile
      ? downgradeTestSeverity(baseSeverity)
      : baseSeverity,
    line: lineNumber,
    snippet: line.trim().slice(0, 300),
    remediation: pattern.remediation,
  };
}

function updateVueScriptState(line: string, ctx: ScanLineContext): void {
  if (ctx.ext !== "vue") {
    return;
  }
  if (VUE_SCRIPT_OPEN_RE.test(line)) {
    ctx.inVueScript = true;
  } else if (VUE_SCRIPT_CLOSE_RE.test(line)) {
    ctx.inVueScript = false;
  }
}

/**
 * Scans a single file for common security anti-patterns.
 */
export function scanFileForPatterns(
  content: string,
  filePath: string
): SastMatch[] {
  const inTestFile = isTestFile(filePath);
  const lines = content.split("\n");
  const matches: SastMatch[] = [];

  if (isGitHubWorkflow(filePath)) {
    for (const wfMatch of scanWorkflowPatterns(lines, content)) {
      matches.push({
        ...wfMatch,
        severity: inTestFile
          ? downgradeTestSeverity(wfMatch.severity)
          : wfMatch.severity,
      });
    }
  }

  const ctx: ScanLineContext = {
    content,
    dockerfile: isDockerfile(filePath),
    ext: getExtension(filePath),
    hasCredentialsTrue: CREDENTIALS_TRUE_RE.test(content),
    inTestFile,
    inVueScript: false,
  };

  for (let i = 0; i < lines.length; i++) {
    const line = truncateLine(lines[i] ?? "");
    updateVueScriptState(line, ctx);
    const commented = isCommentLine(line);

    for (const pattern of PATTERNS) {
      if (!shouldApplyPattern(pattern, line, commented, ctx)) {
        continue;
      }
      matches.push(resolvePatternMatch(pattern, line, i + 1, ctx));
    }
  }

  return matches;
}

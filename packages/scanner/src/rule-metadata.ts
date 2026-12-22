export interface RuleMetadata {
  confidence: "high" | "medium" | "low";
  cwe?: string;
  owasp?: string;
}

const CWE_NUMBER_RE = /^CWE-(\d+)$/i;
const ADVISORY_RULE_RE = /^(?:CVE|GHSA|OSV)-/i;

export const RULE_METADATA: Record<string, RuleMetadata> = {
  // ─── Secrets ────────────────────────────────────────────────────────────────
  "aws-access-key": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "openai-api-key": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "anthropic-api-key": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "high",
  },
  "github-pat": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "github-oauth-token": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "high",
  },
  "github-actions-token": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "high",
  },
  "github-fine-grained-pat": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "high",
  },
  "openai-project-key": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "high",
  },
  "supabase-secret-key": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "high",
  },
  "huggingface-token": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "high",
  },
  "groq-api-key": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "npm-token": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "pypi-token": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "resend-api-key": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "vercel-token": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "discord-bot-token": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "high",
  },
  "stripe-secret-key": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "high",
  },
  "stripe-publishable-key": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "high",
  },
  "google-api-key": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "twilio-api-key": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "pem-private-key": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "generic-password": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "medium",
  },
  "generic-secret": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "medium",
  },
  "database-url": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "jwt-secret": { cwe: "CWE-798", owasp: "A07:2021", confidence: "medium" },
  "slack-token": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "cloudinary-url": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "high-entropy-secret": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "medium",
  },
  "neon-api-key": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "fly-api-token": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "gitlab-pat": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "sendgrid-api-key": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "linear-api-key": { cwe: "CWE-798", owasp: "A07:2021", confidence: "high" },
  "gcp-service-account-key": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "high",
  },

  // ─── SAST, Dockerfile & GitHub Actions ──────────────────────────────────────
  "sql-string-concat": { cwe: "CWE-89", owasp: "A03:2021", confidence: "high" },
  "eval-usage": { cwe: "CWE-95", owasp: "A03:2021", confidence: "high" },
  "dynamic-function-ctor": {
    cwe: "CWE-95",
    owasp: "A03:2021",
    confidence: "high",
  },
  "command-injection": { cwe: "CWE-78", owasp: "A03:2021", confidence: "high" },
  "xss-dangerouslysetinnerhtml": {
    cwe: "CWE-79",
    owasp: "A03:2021",
    confidence: "high",
  },
  "xss-innerhtml": { cwe: "CWE-79", owasp: "A03:2021", confidence: "high" },
  "xss-vue-vhtml": { cwe: "CWE-79", owasp: "A03:2021", confidence: "high" },
  "xss-svelte-html": { cwe: "CWE-79", owasp: "A03:2021", confidence: "high" },
  "path-traversal": { cwe: "CWE-22", owasp: "A01:2021", confidence: "high" },
  "ssrf-user-url": { cwe: "CWE-918", owasp: "A10:2021", confidence: "high" },
  "open-redirect": { cwe: "CWE-601", owasp: "A01:2021", confidence: "medium" },
  "insecure-deserialization": {
    cwe: "CWE-502",
    owasp: "A08:2021",
    confidence: "high",
  },
  "prototype-pollution": {
    cwe: "CWE-1321",
    owasp: "A03:2021",
    confidence: "high",
  },
  "weak-hash-md5": { cwe: "CWE-328", owasp: "A02:2021", confidence: "medium" },
  "weak-hash-sha1": { cwe: "CWE-328", owasp: "A02:2021", confidence: "medium" },
  "random-not-crypto": {
    cwe: "CWE-338",
    owasp: "A02:2021",
    confidence: "high",
  },
  "hardcoded-jwt-none": {
    cwe: "CWE-347",
    owasp: "A07:2021",
    confidence: "high",
  },
  "cors-wildcard": { cwe: "CWE-942", owasp: "A05:2021", confidence: "medium" },
  "cors-wildcard-credentials": {
    cwe: "CWE-942",
    owasp: "A05:2021",
    confidence: "high",
  },
  "disable-ssl-verify": {
    cwe: "CWE-295",
    owasp: "A02:2021",
    confidence: "high",
  },
  "debug-debugger": { cwe: "CWE-489", owasp: "A05:2021", confidence: "high" },
  "todo-fixme-security": { cwe: "CWE-1059", confidence: "low" },
  "dockerfile-curl-pipe-sh": {
    cwe: "CWE-829",
    owasp: "A08:2021",
    confidence: "high",
  },
  "gha-script-injection": {
    cwe: "CWE-94",
    owasp: "A03:2021",
    confidence: "high",
  },
  "gha-pull-request-target-checkout": {
    cwe: "CWE-829",
    owasp: "A08:2021",
    confidence: "high",
  },
  "gha-write-all-permissions": {
    cwe: "CWE-250",
    owasp: "A01:2021",
    confidence: "high",
  },

  // ─── AI / Agent / MCP ───────────────────────────────────────────────────────
  "ai-prompt-injection-template": {
    cwe: "CWE-74",
    owasp: "LLM01:2025",
    confidence: "medium",
  },
  "ai-dynamic-tool-call": {
    cwe: "CWE-74",
    owasp: "LLM06:2025",
    confidence: "medium",
  },
  "ai-unsafe-output-exec": {
    cwe: "CWE-94",
    owasp: "LLM05:2025",
    confidence: "high",
  },
  "ai-permissive-agent-flag": {
    cwe: "CWE-250",
    owasp: "LLM06:2025",
    confidence: "high",
  },
  "ai-unsafe-deserialization-flag": {
    cwe: "CWE-502",
    owasp: "LLM05:2025",
    confidence: "high",
  },
  "mcp-hardcoded-env-secret": {
    cwe: "CWE-798",
    owasp: "A07:2021",
    confidence: "high",
  },
  "mcp-unsafe-shell-command": {
    cwe: "CWE-78",
    owasp: "LLM06:2025",
    confidence: "high",
  },
  "mcp-unpinned-npx": {
    cwe: "CWE-829",
    owasp: "LLM03:2025",
    confidence: "medium",
  },
  "mcp-permissive-auto-approve": {
    cwe: "CWE-250",
    owasp: "LLM06:2025",
    confidence: "high",
  },
};

/**
 * Returns CWE, OWASP, and confidence metadata for a known rule identifier
 * or dependency advisory ID (`CVE-*`, `GHSA-*`, `OSV-*`).
 */
export function getRuleMetadata(
  ruleId: string | null | undefined
): RuleMetadata | null {
  if (!ruleId) {
    return null;
  }
  const key = ruleId.trim();
  const known = RULE_METADATA[key];
  if (known) {
    return known;
  }
  if (ADVISORY_RULE_RE.test(key)) {
    return { cwe: "CWE-1395", owasp: "A06:2021", confidence: "high" };
  }
  return null;
}

/**
 * Formats a CWE identifier (e.g. `"CWE-89"`) as a GitHub Code Scanning SARIF tag
 * (`"external/cwe/cwe-089"`).
 */
export function formatCweSarifTag(cwe: string): string {
  const match = CWE_NUMBER_RE.exec(cwe.trim());
  if (!match?.[1]) {
    return `external/cwe/${cwe.trim().toLowerCase()}`;
  }
  return `external/cwe/cwe-${match[1].padStart(3, "0")}`;
}

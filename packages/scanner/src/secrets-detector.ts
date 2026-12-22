import { truncateLine } from "./limits";
import { isTestFile } from "./test-file";

export interface SecretMatch {
  description: string;
  inComment: boolean;
  line: number;
  remediation: string;
  ruleId?: string;
  severity: "critical" | "high" | "medium" | "low";
  snippet: string;
  title: string;
}

interface SecretPattern {
  description: string;
  id: string;
  isGeneric?: boolean;
  name: string;
  regex: RegExp;
  remediation: string;
  severity: SecretMatch["severity"];
}

const PATTERNS: SecretPattern[] = [
  {
    id: "aws-access-key",
    name: "AWS Access Key",
    regex: /\bAKIA[0-9A-Z]{16}\b/,
    severity: "critical",
    description: "AWS Access Key ID found in source code.",
    remediation:
      "Revoke this key immediately at AWS IAM, then use environment variables or AWS Secrets Manager.",
  },
  {
    id: "openai-api-key",
    name: "OpenAI API Key",
    regex: /\bsk-[A-Za-z0-9]{32,}\b/,
    severity: "critical",
    description: "OpenAI API key found in source code.",
    remediation:
      "Revoke at platform.openai.com/api-keys and store the key in environment variables.",
  },
  {
    id: "anthropic-api-key",
    name: "Anthropic API Key",
    regex: /\bsk-ant-[A-Za-z0-9\-_]{32,}\b/,
    severity: "critical",
    description: "Anthropic API key found in source code.",
    remediation:
      "Revoke at console.anthropic.com and store the key in environment variables.",
  },
  {
    id: "github-pat",
    name: "GitHub Personal Access Token",
    regex: /\bghp_[A-Za-z0-9]{36}\b/,
    severity: "critical",
    description: "GitHub Personal Access Token found in source code.",
    remediation:
      "Revoke at github.com/settings/tokens and store using a secrets manager or environment variable.",
  },
  {
    id: "github-oauth-token",
    name: "GitHub OAuth Token",
    regex: /\bgho_[A-Za-z0-9]{36}\b/,
    severity: "critical",
    description: "GitHub OAuth token found in source code.",
    remediation: "Revoke at github.com/settings/applications.",
  },
  {
    id: "github-actions-token",
    name: "GitHub Actions Token",
    regex: /\bghs_[A-Za-z0-9]{36}\b/,
    severity: "critical",
    description: "GitHub Actions token found in source code.",
    remediation: "Rotate the token in GitHub Actions secrets.",
  },
  {
    id: "github-fine-grained-pat",
    name: "GitHub Fine-Grained PAT",
    regex: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/,
    severity: "critical",
    description:
      "GitHub fine-grained Personal Access Token found in source code.",
    remediation:
      "Revoke at github.com/settings/tokens and load from environment variables.",
  },
  {
    id: "openai-project-key",
    name: "OpenAI Project API Key",
    regex: /\bsk-(?:proj|svcacct|admin)-[A-Za-z0-9\-_]{20,}\b/,
    severity: "critical",
    description:
      "OpenAI project or service-account API key found in source code.",
    remediation:
      "Revoke at platform.openai.com/api-keys and store the key in environment variables.",
  },
  {
    id: "supabase-secret-key",
    name: "Supabase Secret Key",
    regex: /\bsbp_[a-f0-9]{40}\b|\bsb_secret_[A-Za-z0-9\-_]{20,}\b/,
    severity: "critical",
    description: "Supabase secret or management token found in source code.",
    remediation:
      "Rotate the token in the Supabase dashboard and store it in environment variables.",
  },
  {
    id: "huggingface-token",
    name: "Hugging Face Token",
    regex: /\bhf_[A-Za-z0-9]{30,}\b/,
    severity: "critical",
    description: "Hugging Face access token found in source code.",
    remediation:
      "Revoke at huggingface.co/settings/tokens and store in environment variables.",
  },
  {
    id: "groq-api-key",
    name: "Groq API Key",
    regex: /\bgsk_[A-Za-z0-9]{30,}\b/,
    severity: "critical",
    description: "Groq API key found in source code.",
    remediation:
      "Revoke at console.groq.com/keys and store in environment variables.",
  },
  {
    id: "npm-token",
    name: "npm Access Token",
    regex: /\bnpm_[A-Za-z0-9]{36}\b/,
    severity: "critical",
    description: "npm automation or publish token found in source code.",
    remediation:
      "Revoke at npmjs.com/settings/~/tokens and store in CI secrets.",
  },
  {
    id: "pypi-token",
    name: "PyPI API Token",
    regex: /\bpypi-[A-Za-z0-9\-_]{40,}\b/,
    severity: "critical",
    description: "PyPI upload API token found in source code.",
    remediation:
      "Revoke at pypi.org/manage/account/token/ and store in CI secrets.",
  },
  {
    id: "resend-api-key",
    name: "Resend API Key",
    regex: /\bre_[A-Za-z0-9_]{24,}\b/,
    severity: "high",
    description: "Resend email API key found in source code.",
    remediation:
      "Revoke at resend.com/api-keys and store in environment variables.",
  },
  {
    id: "vercel-token",
    name: "Vercel Access Token",
    regex: /\bvcp_[A-Za-z0-9]{24,}\b/,
    severity: "high",
    description: "Vercel platform access token found in source code.",
    remediation:
      "Revoke at vercel.com/account/tokens and store in environment variables.",
  },
  {
    id: "discord-bot-token",
    name: "Discord Bot Token",
    regex: /\b[MN][A-Za-z\d]{23,25}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}\b/,
    severity: "critical",
    description: "Discord bot token found in source code.",
    remediation:
      "Regenerate the bot token in the Discord Developer Portal and store in env vars.",
  },
  {
    id: "stripe-secret-key",
    name: "Stripe Secret Key",
    regex: /\bsk_live_[A-Za-z0-9]{24,}\b/,
    severity: "critical",
    description: "Stripe live secret key found in source code.",
    remediation:
      "Revoke at dashboard.stripe.com/apikeys and use environment variables.",
  },
  {
    id: "stripe-publishable-key",
    name: "Stripe Publishable Key",
    regex: /\bpk_live_[A-Za-z0-9]{24,}\b/,
    severity: "medium",
    description: "Stripe live publishable key found in source code.",
    remediation:
      "While publishable keys are less sensitive, avoid committing them. Use environment variables.",
  },
  {
    id: "google-api-key",
    name: "Google API Key",
    regex: /\bAIza[0-9A-Za-z\-_]{35}\b/,
    severity: "high",
    description: "Google API key found in source code.",
    remediation:
      "Restrict the key in Google Cloud Console and store it in environment variables.",
  },
  {
    id: "twilio-api-key",
    name: "Twilio API Key",
    regex: /\bSK[0-9a-fA-F]{32}\b/,
    severity: "critical",
    description: "Twilio API key found in source code.",
    remediation: "Revoke at console.twilio.com and store in env vars.",
  },
  {
    id: "pem-private-key",
    name: "PEM Private Key",
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/,
    severity: "critical",
    description: "Private key (PEM format) found in source code.",
    remediation:
      "Revoke and regenerate this key pair. Never commit private keys. Store them in a secrets manager.",
  },
  {
    id: "generic-password",
    name: "Generic Password Assignment",
    regex: /(?<![:-])(?:password|passwd|pwd)\s*[=:]\s*['"][^'"]{6,}['"]/i,
    severity: "high",
    isGeneric: true,
    description: "Hardcoded password found in source code.",
    remediation:
      "Remove the password and use environment variables or a secrets manager.",
  },
  {
    id: "generic-secret",
    name: "Generic Secret Assignment",
    regex:
      /(?<![:-])(?:secret|api_key|apikey|access_token)\s*[=:]\s*['"][^'"]{8,}['"]/i,
    severity: "high",
    isGeneric: true,
    description: "Hardcoded secret or API key found in source code.",
    remediation: "Use environment variables or a dedicated secrets manager.",
  },
  {
    id: "database-url",
    name: "Database Connection String",
    regex: /(?:postgres|mysql|mongodb|redis):\/\/[^:]+:[^@]+@[a-zA-Z0-9.\-_]+/i,
    severity: "critical",
    isGeneric: true,
    description: "Database connection string with credentials found in source.",
    remediation:
      "Remove credentials from the connection string and use environment variables.",
  },
  {
    id: "jwt-secret",
    name: "JWT Secret",
    regex: /jwt[_-]?secret\s*[=:]\s*['"][^'"]{8,}['"]/i,
    severity: "high",
    isGeneric: true,
    description: "JWT secret found in source code.",
    remediation:
      "Use a randomly generated secret from environment variables. Rotate the existing secret.",
  },
  {
    id: "slack-token",
    name: "Slack Token",
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/,
    severity: "critical",
    description: "Slack token found in source code.",
    remediation: "Revoke at api.slack.com/apps and store in environment vars.",
  },
  {
    id: "cloudinary-url",
    name: "Cloudinary URL",
    regex: /cloudinary:\/\/[0-9]+:[A-Za-z0-9_-]+@[a-zA-Z0-9]+/,
    severity: "high",
    description: "Cloudinary API credentials found in source code.",
    remediation: "Regenerate credentials at cloudinary.com and use env vars.",
  },
  {
    id: "neon-api-key",
    name: "Neon API Key",
    regex: /\bnapi_[A-Za-z0-9]{40,}\b/,
    severity: "critical",
    description: "Neon database API key found in source code.",
    remediation:
      "Revoke at console.neon.tech and store the key in environment variables.",
  },
  {
    id: "fly-api-token",
    name: "Fly.io API Token",
    regex: /\b(?:fo1_|fm2_)[A-Za-z0-9_-]{30,}\b/,
    severity: "critical",
    description: "Fly.io API token found in source code.",
    remediation:
      "Revoke the token via `fly tokens revoke` and store it in CI/environment secrets.",
  },
  {
    id: "gitlab-pat",
    name: "GitLab Personal Access Token",
    regex: /\bglpat-[A-Za-z0-9_-]{20,}\b/,
    severity: "critical",
    description: "GitLab Personal Access Token found in source code.",
    remediation:
      "Revoke in GitLab User Settings > Access Tokens and load from environment variables.",
  },
  {
    id: "sendgrid-api-key",
    name: "SendGrid API Key",
    regex: /\bSG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{30,}\b/,
    severity: "critical",
    description: "SendGrid API key found in source code.",
    remediation:
      "Delete and rotate the API key in SendGrid Settings and store it in environment variables.",
  },
  {
    id: "linear-api-key",
    name: "Linear API Key",
    regex: /\blin_api_[A-Za-z0-9]{30,}\b/,
    severity: "high",
    description: "Linear API key found in source code.",
    remediation:
      "Revoke at linear.app/settings/api and store it in environment variables.",
  },
  {
    id: "gcp-service-account-key",
    name: "GCP Service Account Private Key",
    regex: /"private_key"\s*:\s*"-----BEGIN[^"]*PRIVATE KEY-----/,
    severity: "critical",
    description:
      "Google Cloud Service Account JSON private key found in source code.",
    remediation:
      "Revoke the key in Google Cloud IAM and use Workload Identity Federation or a secrets manager.",
  },
];

// Patterns to skip (common false positives)
const IGNORE_PATTERNS = [
  /example/i,
  /placeholder/i,
  /your[_-]?key/i,
  /xxx+/i,
  /0{20,}/,
  /test/i,
  /fake/i,
  /dummy/i,
];

function isFalsePositive(match: string): boolean {
  return IGNORE_PATTERNS.some((p) => p.test(match));
}

function isCommentLine(line: string): boolean {
  const trimmed = line.trimStart();
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("*")
  );
}

/** Marker appended to a finding's description when it lives in a test file. */
const TEST_FILE_DESCRIPTION_SUFFIX = " (detected in a test file)";

/**
 * Builds a finding for a matched pattern. Findings in test files are reported
 * at `low` severity (intentional fixtures) while production files keep the
 * pattern's original severity.
 */
function buildSecretMatch(
  pattern: SecretPattern,
  filePath: string,
  lineNumber: number,
  scannedLine: string,
  inComment: boolean,
  inTestFile: boolean
): SecretMatch {
  return {
    ruleId: pattern.id,
    title: `${pattern.name} exposed in ${filePath}`,
    description: inTestFile
      ? `${pattern.description}${TEST_FILE_DESCRIPTION_SUFFIX}`
      : pattern.description,
    inComment,
    severity: inTestFile ? "low" : pattern.severity,
    line: lineNumber,
    snippet: scannedLine.trim().slice(0, 200),
    remediation: pattern.remediation,
  };
}

const MIN_ENTROPY_BITS = 4.2;
const ENTROPY_ASSIGNMENT_RE =
  /\b[A-Za-z0-9_]*(?:secret|token|key|passwd|password|credential|auth|bearer|private)[A-Za-z0-9_]*\s*[=:]\s*['"]([A-Za-z0-9+/=_-]{20,128})['"]/i;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HAS_LETTER_RE = /[A-Za-z]/;
const HAS_DIGIT_RE = /\d/;

/**
 * Computes Shannon entropy (bits per character) of a string literal.
 */
export function shannonEntropy(value: string): number {
  if (value.length === 0) {
    return 0;
  }
  const counts = new Map<string, number>();
  for (const ch of value) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function isEntropyCandidateSkipped(candidate: string): boolean {
  return (
    isFalsePositive(candidate) ||
    UUID_RE.test(candidate) ||
    candidate.startsWith("/") ||
    !(HAS_LETTER_RE.test(candidate) && HAS_DIGIT_RE.test(candidate))
  );
}

function matchHighEntropySecret(
  scannedLine: string,
  filePath: string,
  lineNumber: number,
  inComment: boolean
): SecretMatch | null {
  const match = ENTROPY_ASSIGNMENT_RE.exec(scannedLine);
  const candidate = match?.[1];
  if (!candidate || isEntropyCandidateSkipped(candidate)) {
    return null;
  }
  const entropy = shannonEntropy(candidate);
  if (entropy < MIN_ENTROPY_BITS) {
    return null;
  }
  return {
    ruleId: "high-entropy-secret",
    title: `High-Entropy Secret Assignment exposed in ${filePath}`,
    description: `High-entropy literal (Shannon entropy ${entropy.toFixed(2)} bits/char) assigned to a credential-like identifier.`,
    inComment,
    severity: "medium",
    line: lineNumber,
    snippet: scannedLine.trim().slice(0, 200),
    remediation:
      "Verify whether this high-entropy literal is a live credential. If so, rotate it and load it from environment variables or a secrets manager.",
  };
}

function matchNamedPatterns(
  scannedLine: string,
  filePath: string,
  lineNumber: number,
  inComment: boolean,
  inTestFile: boolean,
  seen: Set<string>
): SecretMatch[] {
  const found: SecretMatch[] = [];
  for (const pattern of PATTERNS) {
    pattern.regex.lastIndex = 0;
    const matchResult = pattern.regex.exec(scannedLine);
    if (!matchResult) {
      continue;
    }

    if (isFalsePositive(matchResult[0])) {
      continue;
    }

    const dedupeKey = `${filePath}:${lineNumber}:${pattern.name}`;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);

    if (inTestFile && pattern.isGeneric) {
      continue;
    }

    found.push(
      buildSecretMatch(
        pattern,
        filePath,
        lineNumber,
        scannedLine,
        inComment,
        inTestFile
      )
    );
  }
  return found;
}

/**
 * Scans a single file's content for hardcoded secrets.
 * Returns one finding per matched line (deduped by pattern+line).
 */
export function scanFileForSecrets(
  content: string,
  filePath: string
): SecretMatch[] {
  const lines = content.split("\n");
  const matches: SecretMatch[] = [];
  const seen = new Set<string>();
  const inTestFile = isTestFile(filePath);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const scannedLine = truncateLine(line);
    const inComment = isCommentLine(scannedLine);
    const lineNumber = i + 1;

    const named = matchNamedPatterns(
      scannedLine,
      filePath,
      lineNumber,
      inComment,
      inTestFile,
      seen
    );
    matches.push(...named);

    if (named.length === 0 && !inTestFile) {
      const entropyMatch = matchHighEntropySecret(
        scannedLine,
        filePath,
        lineNumber,
        inComment
      );
      if (entropyMatch) {
        matches.push(entropyMatch);
      }
    }
  }

  return matches;
}

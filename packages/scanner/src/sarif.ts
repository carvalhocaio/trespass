import { formatCweSarifTag, getRuleMetadata } from "./rule-metadata";

export type SarifLevel = "error" | "warning" | "note";

export interface SarifFindingInput {
  category: "ai" | "dependency" | "llm" | "sast" | "secret";
  description: string;
  file: string | null;
  fingerprint?: string | null;
  line: number | null;
  remediation?: string | null;
  ruleId?: string | null;
  severity: "critical" | "high" | "medium" | "low" | "info";
  snippet?: string | null;
  title: string;
}

export interface SarifOptions {
  informationUri?: string;
  toolVersion?: string;
}

interface SarifRule {
  help?: { text: string };
  id: string;
  name: string;
  properties: {
    precision?: "high" | "medium" | "low";
    "security-severity": string;
    tags: string[];
  };
  shortDescription: { text: string };
}

interface SarifLocation {
  physicalLocation: {
    artifactLocation: {
      uri: string;
    };
    region?: {
      snippet?: { text: string };
      startLine: number;
    };
  };
}

interface SarifResult {
  level: SarifLevel;
  locations?: SarifLocation[];
  message: { text: string };
  partialFingerprints?: {
    primaryLocationLineHash: string;
  };
  ruleId: string;
}

export interface SarifLog {
  $schema: string;
  runs: [
    {
      results: SarifResult[];
      tool: {
        driver: {
          informationUri: string;
          name: string;
          rules: SarifRule[];
          version: string;
        };
      };
    },
  ];
  version: "2.1.0";
}

const SLUG_NON_ALNUM_RE = /[^a-z0-9]+/g;
const SLUG_TRIM_RE = /^-+|-+$/g;
const LEADING_SLASHES_RE = /^\/+/;
const BACKSLASH_RE = /\\/g;

const SEVERITY_META: Record<
  SarifFindingInput["severity"],
  { level: SarifLevel; score: string }
> = {
  critical: { level: "error", score: "9.5" },
  high: { level: "error", score: "7.5" },
  medium: { level: "warning", score: "5.0" },
  low: { level: "note", score: "2.5" },
  info: { level: "note", score: "1.0" },
};

function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(SLUG_NON_ALNUM_RE, "-")
    .replace(SLUG_TRIM_RE, "");
  return slug || "finding";
}

function resolveRuleId(f: SarifFindingInput): string {
  if (f.ruleId && f.ruleId.trim().length > 0) {
    return f.ruleId.trim();
  }
  return `${f.category}/${slugifyTitle(f.title)}`;
}

function normalizeUri(filePath: string): string {
  return filePath.replace(BACKSLASH_RE, "/").replace(LEADING_SLASHES_RE, "");
}

function buildLocation(f: SarifFindingInput): SarifLocation | null {
  if (!f.file) {
    return null;
  }
  const physicalLocation: SarifLocation["physicalLocation"] = {
    artifactLocation: {
      uri: normalizeUri(f.file),
    },
  };
  if (f.line !== null && f.line >= 1) {
    const snippetText = f.snippet?.trim();
    const region: SarifLocation["physicalLocation"]["region"] = {
      startLine: f.line,
    };
    if (snippetText) {
      region.snippet = {
        text: f.category === "secret" ? "[redacted secret]" : snippetText,
      };
    }
    physicalLocation.region = region;
  }
  return { physicalLocation };
}

function buildSarifRule(
  ruleId: string,
  f: SarifFindingInput,
  score: string
): SarifRule {
  const ruleMeta = getRuleMetadata(ruleId);
  const tags = ["security", f.category];
  if (ruleMeta?.cwe) {
    tags.push(formatCweSarifTag(ruleMeta.cwe));
  }
  if (ruleMeta?.owasp) {
    tags.push(`owasp/${ruleMeta.owasp.toLowerCase()}`);
  }
  const rule: SarifRule = {
    id: ruleId,
    name: f.title,
    shortDescription: { text: f.title },
    properties: {
      tags,
      "security-severity": score,
      ...(ruleMeta ? { precision: ruleMeta.confidence } : {}),
    },
  };
  if (f.remediation && f.remediation.trim().length > 0) {
    rule.help = { text: f.remediation.trim() };
  }
  return rule;
}

/**
 * Serializes Trespass findings into a SARIF 2.1.0 log compatible with
 * GitHub Code Scanning and standard static-analysis consumers.
 */
export function toSarifLog(
  findings: SarifFindingInput[],
  options: SarifOptions = {}
): SarifLog {
  const rulesById = new Map<string, SarifRule>();
  const results: SarifResult[] = [];

  for (const f of findings) {
    const ruleId = resolveRuleId(f);
    const meta = SEVERITY_META[f.severity];

    if (!rulesById.has(ruleId)) {
      rulesById.set(ruleId, buildSarifRule(ruleId, f, meta.score));
    }

    const location = buildLocation(f);
    const result: SarifResult = {
      ruleId,
      level: meta.level,
      message: { text: f.description || f.title },
    };
    if (location) {
      result.locations = [location];
    }
    if (f.fingerprint && f.fingerprint.trim().length > 0) {
      result.partialFingerprints = {
        primaryLocationLineHash: f.fingerprint.trim(),
      };
    }
    results.push(result);
  }

  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "Trespass",
            version: options.toolVersion ?? "1.18.0",
            informationUri:
              options.informationUri ??
              "https://github.com/carvalhocaio/trespass",
            rules: [...rulesById.values()],
          },
        },
        results,
      },
    ],
  };
}

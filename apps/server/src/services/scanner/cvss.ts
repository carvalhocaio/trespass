export type SeverityLevel = "critical" | "high" | "medium" | "low";

const CVSS_V3_PREFIX_RE = /^CVSS:3\.[01]\//;

const AV_WEIGHTS: Record<string, number> = {
  N: 0.85,
  A: 0.62,
  L: 0.55,
  P: 0.2,
};

const AC_WEIGHTS: Record<string, number> = {
  L: 0.77,
  H: 0.44,
};

const PR_WEIGHTS_UNCHANGED: Record<string, number> = {
  N: 0.85,
  L: 0.62,
  H: 0.27,
};

const PR_WEIGHTS_CHANGED: Record<string, number> = {
  N: 0.85,
  L: 0.68,
  H: 0.5,
};

const UI_WEIGHTS: Record<string, number> = {
  N: 0.85,
  R: 0.62,
};

const CIA_WEIGHTS: Record<string, number> = {
  N: 0,
  L: 0.22,
  H: 0.56,
};

const TEXT_SEVERITY_MAP: Record<string, SeverityLevel> = {
  CRITICAL: "critical",
  HIGH: "high",
  MODERATE: "medium",
  MEDIUM: "medium",
  LOW: "low",
};

function roundUp1(value: number): number {
  const intInput = Math.round(value * 100_000);
  if (intInput % 10_000 === 0) {
    return intInput / 100_000;
  }
  return (Math.floor(intInput / 10_000) + 1) / 10;
}

function parseVectorMetrics(vector: string): Record<string, string> {
  const metrics: Record<string, string> = {};
  for (const part of vector.split("/").slice(1)) {
    const colonIdx = part.indexOf(":");
    if (colonIdx > 0) {
      metrics[part.slice(0, colonIdx)] = part.slice(colonIdx + 1);
    }
  }
  return metrics;
}

/**
 * Computes the CVSS v3.0 / v3.1 Base Score (0.0 – 10.0) from a vector string.
 * Returns null if the vector is malformed or missing required base metrics.
 */
export function calculateCvssV3BaseScore(vector: string): number | null {
  if (!CVSS_V3_PREFIX_RE.test(vector)) {
    return null;
  }

  const m = parseVectorMetrics(vector);
  const scopeChanged = m.S === "C";
  if (m.S !== "U" && !scopeChanged) {
    return null;
  }

  const av = AV_WEIGHTS[m.AV ?? ""];
  const ac = AC_WEIGHTS[m.AC ?? ""];
  const prMap = scopeChanged ? PR_WEIGHTS_CHANGED : PR_WEIGHTS_UNCHANGED;
  const pr = prMap[m.PR ?? ""];
  const ui = UI_WEIGHTS[m.UI ?? ""];
  const c = CIA_WEIGHTS[m.C ?? ""];
  const i = CIA_WEIGHTS[m.I ?? ""];
  const a = CIA_WEIGHTS[m.A ?? ""];

  if (
    av === undefined ||
    ac === undefined ||
    pr === undefined ||
    ui === undefined ||
    c === undefined ||
    i === undefined ||
    a === undefined
  ) {
    return null;
  }

  const iss = 1 - (1 - c) * (1 - i) * (1 - a);
  if (iss <= 0) {
    return 0;
  }

  const impact = scopeChanged
    ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15
    : 6.42 * iss;
  const exploitability = 8.22 * av * ac * pr * ui;

  const rawScore = scopeChanged
    ? Math.min(1.08 * (impact + exploitability), 10)
    : Math.min(impact + exploitability, 10);

  return roundUp1(rawScore);
}

/**
 * Parses either a numeric CVSS score ("9.8") or a CVSS v3.x vector string.
 */
export function parseCvssScore(
  scoreOrVector: string | undefined
): number | null {
  if (!scoreOrVector) {
    return null;
  }
  const trimmed = scoreOrVector.trim();
  if (CVSS_V3_PREFIX_RE.test(trimmed)) {
    return calculateCvssV3BaseScore(trimmed);
  }
  const numeric = Number.parseFloat(trimmed);
  return Number.isFinite(numeric) ? numeric : null;
}

export function scoreToSeverity(score: number): SeverityLevel {
  if (score >= 9.0) {
    return "critical";
  }
  if (score >= 7.0) {
    return "high";
  }
  if (score >= 4.0) {
    return "medium";
  }
  return "low";
}

export function parseTextSeverity(
  label: string | undefined
): SeverityLevel | null {
  if (!label) {
    return null;
  }
  return TEXT_SEVERITY_MAP[label.trim().toUpperCase()] ?? null;
}

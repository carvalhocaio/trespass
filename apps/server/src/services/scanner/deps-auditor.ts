import type { PackageManifest } from "@trespass/github";
import {
  parseCvssScore,
  parseTextSeverity,
  type SeverityLevel,
  scoreToSeverity,
} from "./cvss";
import {
  extractDependenciesFromManifests,
  type FindingEcosystem,
  type ParsedDependency,
  parsePackageJsonDeps,
  parseRequirementsTxtDeps,
} from "./lockfile-parsers";

export interface DepsVuln {
  cveId: string | null;
  description: string;
  ecosystem: FindingEcosystem;
  fixedIn: string | null;
  installedVersion: string;
  manifestPath: string;
  packageName: string;
  remediation: string;
  ruleId?: string;
  severity: SeverityLevel;
  title: string;
}

interface OsvVuln {
  affected?: {
    ranges?: {
      type: string;
      events?: { fixed?: string }[];
    }[];
  }[];
  aliases?: string[];
  database_specific?: {
    severity?: string;
  };
  details?: string;
  id: string;
  severity?: { type: string; score: string }[];
  summary?: string;
}

interface OsvBatchResult {
  results: { vulns?: OsvVuln[] }[];
}

function parseSeverity(vuln: OsvVuln): SeverityLevel {
  const cvss = vuln.severity?.find(
    (s) => s.type === "CVSS_V3" || s.type === "CVSS_V4"
  );
  const cvssScore = parseCvssScore(cvss?.score);
  if (cvssScore !== null) {
    return scoreToSeverity(cvssScore);
  }

  return parseTextSeverity(vuln.database_specific?.severity) ?? "low";
}

function fixedVersion(vuln: OsvVuln): string | null {
  for (const affected of vuln.affected ?? []) {
    for (const range of affected.ranges ?? []) {
      for (const event of range.events ?? []) {
        if (event.fixed) {
          return event.fixed;
        }
      }
    }
  }
  return null;
}

function findCve(vuln: OsvVuln): string | null {
  return vuln.aliases?.find((a) => a.startsWith("CVE-")) ?? null;
}

export function parseNpmDeps(
  content: string
): { name: string; version: string }[] {
  return parsePackageJsonDeps(content).map(({ name, version }) => ({
    name,
    version,
  }));
}

export function parsePythonDeps(
  content: string
): { name: string; version: string }[] {
  return parseRequirementsTxtDeps(content).map(({ name, version }) => ({
    name,
    version,
  }));
}

// ─── OSV batch query + hydration ──────────────────────────────────────────────

const OSV_BATCH_URL = "https://api.osv.dev/v1/querybatch";
const OSV_VULN_URL = "https://api.osv.dev/v1/vulns";
const BATCH_SIZE = 100;
const HYDRATE_CONCURRENCY = 8;
const HYDRATE_TIMEOUT_MS = 10_000;

function needsHydration(vuln: OsvVuln): boolean {
  return !(
    vuln.summary ||
    vuln.details ||
    vuln.affected ||
    vuln.severity ||
    vuln.database_specific
  );
}

async function fetchOsvVuln(id: string): Promise<OsvVuln | null> {
  try {
    const res = await fetch(`${OSV_VULN_URL}/${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(HYDRATE_TIMEOUT_MS),
    });
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as OsvVuln;
  } catch {
    return null;
  }
}

async function hydrateOsvVulns(ids: string[]): Promise<Map<string, OsvVuln>> {
  const hydrated = new Map<string, OsvVuln>();
  const pending = [...new Set(ids)];

  const workers = Array.from(
    { length: Math.min(HYDRATE_CONCURRENCY, pending.length) },
    async () => {
      for (let id = pending.shift(); id !== undefined; id = pending.shift()) {
        const full = await fetchOsvVuln(id);
        if (full) {
          hydrated.set(id, full);
        }
      }
    }
  );

  await Promise.all(workers);
  return hydrated;
}

async function queryOsv(
  deps: ParsedDependency[]
): Promise<{ dep: ParsedDependency; vulns: OsvVuln[] }[]> {
  const matches: { dep: ParsedDependency; vulns: OsvVuln[] }[] = [];

  for (let i = 0; i < deps.length; i += BATCH_SIZE) {
    const batch = deps.slice(i, i + BATCH_SIZE);
    const body = {
      queries: batch.map((p) => ({
        version: p.version,
        package: { name: p.name, ecosystem: p.ecosystem },
      })),
    };

    const res = await fetch(OSV_BATCH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      continue;
    }

    const data = (await res.json()) as OsvBatchResult;
    for (let j = 0; j < batch.length; j++) {
      const dep = batch[j];
      const vulns = data.results[j]?.vulns ?? [];
      if (dep && vulns.length > 0) {
        matches.push({ dep, vulns });
      }
    }
  }

  return matches;
}

/**
 * Audits dependency manifests and lockfiles against the OSV.dev vulnerability
 * database, hydrating minimal batch records via `/v1/vulns/{id}` when needed.
 */
export async function auditDependencies(
  manifests: PackageManifest[]
): Promise<DepsVuln[]> {
  const deps = extractDependenciesFromManifests(manifests);
  if (deps.length === 0) {
    return [];
  }

  const rawMatches = await queryOsv(deps);
  const toHydrate = rawMatches
    .flatMap((m) => m.vulns)
    .filter(needsHydration)
    .map((v) => v.id);

  const hydratedMap =
    toHydrate.length > 0
      ? await hydrateOsvVulns(toHydrate)
      : new Map<string, OsvVuln>();

  const findings: DepsVuln[] = [];
  for (const { dep, vulns } of rawMatches) {
    for (const rawVuln of vulns) {
      const hydrated = hydratedMap.get(rawVuln.id);
      const vuln = hydrated ? { ...rawVuln, ...hydrated } : rawVuln;
      const fixed = fixedVersion(vuln);

      const cveId = findCve(vuln);
      findings.push({
        ruleId: cveId ?? vuln.id,
        packageName: dep.name,
        installedVersion: dep.version,
        ecosystem: dep.findingEcosystem,
        manifestPath: dep.manifestPath,
        severity: parseSeverity(vuln),
        title: vuln.summary ?? `Vulnerability in ${dep.name}`,
        description:
          vuln.details ?? vuln.summary ?? "See OSV entry for details.",
        cveId,
        fixedIn: fixed,
        remediation: fixed
          ? `Update ${dep.name} to version ${fixed} or later.`
          : `Review ${vuln.id} and update ${dep.name} to a patched version.`,
      });
    }
  }

  return findings;
}

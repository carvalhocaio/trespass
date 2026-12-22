import {
  parseCvssScore,
  parseTextSeverity,
  type SeverityLevel,
  scoreToSeverity,
} from "./cvss";
import {
  extractDependenciesFromManifests,
  type FindingEcosystem,
  type PackageManifest,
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

interface OsvRangeEvent {
  fixed?: string;
  introduced?: string;
  last_affected?: string;
  limit?: string;
}

interface OsvRange {
  events?: OsvRangeEvent[];
  type: string;
}

interface OsvAffected {
  package?: {
    ecosystem?: string;
    name?: string;
  };
  ranges?: OsvRange[];
  versions?: string[];
}

interface OsvVuln {
  affected?: OsvAffected[];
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

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

interface SemverInterval {
  fixed: ParsedSemver | null;
  fixedRaw: string | null;
  introduced: ParsedSemver;
  lastAffected: ParsedSemver | null;
  limit: ParsedSemver | null;
}

const SEMVER_RE =
  /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;
const NUMERIC_ID_RE = /^\d+$/;
const ZERO_SEMVER: ParsedSemver = {
  major: 0,
  minor: 0,
  patch: 0,
  prerelease: [],
};
const MAX_DEP_DESCRIPTION_LENGTH = 3500;
const TRUNCATION_NOTICE = "\n\n... (truncated; see full OSV advisory)";

function parseSemver(version: string): ParsedSemver | null {
  const match = SEMVER_RE.exec(version.trim());
  if (!match) {
    return null;
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split(".") : [],
  };
}

function comparePrereleaseIdentifier(partA: string, partB: string): number {
  const aNum = NUMERIC_ID_RE.test(partA);
  const bNum = NUMERIC_ID_RE.test(partB);
  if (aNum && bNum) {
    return Number(partA) < Number(partB) ? -1 : 1;
  }
  if (aNum !== bNum) {
    return aNum ? -1 : 1;
  }
  return partA < partB ? -1 : 1;
}

function comparePrerelease(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) {
    return 0;
  }
  if (a.length === 0) {
    return 1;
  }
  if (b.length === 0) {
    return -1;
  }
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const partA = a[i];
    const partB = b[i];
    if (partA === undefined) {
      return -1;
    }
    if (partB === undefined) {
      return 1;
    }
    if (partA !== partB) {
      return comparePrereleaseIdentifier(partA, partB);
    }
  }
  return 0;
}

function compareSemver(a: ParsedSemver, b: ParsedSemver): number {
  if (a.major !== b.major) {
    return a.major - b.major;
  }
  if (a.minor !== b.minor) {
    return a.minor - b.minor;
  }
  if (a.patch !== b.patch) {
    return a.patch - b.patch;
  }
  return comparePrerelease(a.prerelease, b.prerelease);
}

function getRelevantAffected(
  vuln: OsvVuln,
  packageName: string
): OsvAffected[] {
  const all = vuln.affected ?? [];
  const matching = all.filter((a) => a.package?.name === packageName);
  if (matching.length > 0) {
    return matching;
  }
  if (all.some((a) => a.package?.name)) {
    return [];
  }
  return all;
}

function createInterval(introduced: ParsedSemver): SemverInterval {
  return {
    introduced,
    fixed: null,
    fixedRaw: null,
    lastAffected: null,
    limit: null,
  };
}

function closeIntervalWithEvent(
  event: OsvRangeEvent,
  current: SemverInterval | null
): SemverInterval | null {
  if (event.fixed !== undefined) {
    const target = current ?? createInterval(ZERO_SEMVER);
    const fixed = parseSemver(event.fixed);
    if (fixed) {
      target.fixed = fixed;
      target.fixedRaw = event.fixed;
    }
    return target;
  }
  if (event.last_affected !== undefined) {
    const target = current ?? createInterval(ZERO_SEMVER);
    target.lastAffected = parseSemver(event.last_affected);
    return target;
  }
  if (event.limit !== undefined && current) {
    current.limit = parseSemver(event.limit);
    return current;
  }
  return null;
}

function parseRangeEvents(events: OsvRangeEvent[]): SemverInterval[] {
  const intervals: SemverInterval[] = [];
  let current: SemverInterval | null = null;

  for (const event of events) {
    if (event.introduced !== undefined) {
      if (current) {
        intervals.push(current);
      }
      const intro =
        event.introduced === "0" ? ZERO_SEMVER : parseSemver(event.introduced);
      current = intro ? createInterval(intro) : null;
      continue;
    }

    const closed = closeIntervalWithEvent(event, current);
    if (closed) {
      intervals.push(closed);
      current = null;
    }
  }

  if (current) {
    intervals.push(current);
  }
  return intervals;
}

function extractSemverIntervals(affectedList: OsvAffected[]): SemverInterval[] {
  const intervals: SemverInterval[] = [];
  for (const affected of affectedList) {
    for (const range of affected.ranges ?? []) {
      if (range.type !== "SEMVER") {
        continue;
      }
      intervals.push(...parseRangeEvents(range.events ?? []));
    }
  }
  return intervals;
}

function isBoundedInterval(iv: SemverInterval): boolean {
  return iv.fixed !== null || iv.lastAffected !== null || iv.limit !== null;
}

function intervalContains(
  iv: SemverInterval,
  installed: ParsedSemver
): boolean {
  if (compareSemver(installed, iv.introduced) < 0) {
    return false;
  }
  if (iv.fixed && compareSemver(installed, iv.fixed) >= 0) {
    return false;
  }
  if (iv.lastAffected && compareSemver(installed, iv.lastAffected) > 0) {
    return false;
  }
  if (iv.limit && compareSemver(installed, iv.limit) >= 0) {
    return false;
  }
  return true;
}

function isLowerBranchOpenRangeFalsePositive(
  vuln: OsvVuln,
  packageName: string,
  installedVersion: string
): boolean {
  const installed = parseSemver(installedVersion);
  if (!installed) {
    return false;
  }

  const relevant = getRelevantAffected(vuln, packageName);
  if (relevant.some((a) => a.versions?.includes(installedVersion))) {
    return false;
  }

  const intervals = extractSemverIntervals(relevant);
  if (intervals.length === 0) {
    return false;
  }

  const bounded = intervals.filter(isBoundedInterval);
  if (bounded.some((iv) => intervalContains(iv, installed))) {
    return false;
  }

  const matchingOpen = intervals.filter(
    (iv) => !isBoundedInterval(iv) && intervalContains(iv, installed)
  );
  if (matchingOpen.length === 0) {
    return false;
  }

  return matchingOpen.every((openIv) =>
    bounded.some(
      (iv) =>
        compareSemver(iv.introduced, openIv.introduced) > 0 &&
        compareSemver(installed, iv.introduced) >= 0 &&
        !intervalContains(iv, installed)
    )
  );
}

function firstRawFixed(affectedList: OsvAffected[]): string | null {
  for (const affected of affectedList) {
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

function fixedVersion(
  vuln: OsvVuln,
  packageName: string,
  installedVersion: string
): string | null {
  const relevant = getRelevantAffected(vuln, packageName);
  const installed = parseSemver(installedVersion);
  const intervals = extractSemverIntervals(relevant);

  if (!installed || intervals.length === 0) {
    return firstRawFixed(relevant);
  }

  const matchingFixed = intervals.filter(
    (iv): iv is SemverInterval & { fixed: ParsedSemver; fixedRaw: string } =>
      iv.fixed !== null &&
      iv.fixedRaw !== null &&
      intervalContains(iv, installed)
  );
  if (matchingFixed.length > 0) {
    matchingFixed.sort((a, b) => {
      const introDiff = compareSemver(b.introduced, a.introduced);
      if (introDiff !== 0) {
        return introDiff;
      }
      return compareSemver(a.fixed, b.fixed);
    });
    return matchingFixed[0]?.fixedRaw ?? null;
  }

  const higherFixed = intervals.filter(
    (iv): iv is SemverInterval & { fixed: ParsedSemver; fixedRaw: string } =>
      iv.fixed !== null &&
      iv.fixedRaw !== null &&
      compareSemver(iv.fixed, installed) > 0
  );
  if (higherFixed.length > 0) {
    higherFixed.sort((a, b) => compareSemver(a.fixed, b.fixed));
    return higherFixed[0]?.fixedRaw ?? null;
  }

  return null;
}

/**
 * Formats a dependency vulnerability description with package/CVE/fix
 * metadata at the top so SARIF consumers (e.g. GitHub's 4096-char cap)
 * never truncate essential triage fields.
 */
export function formatDependencyFindingDescription(vuln: DepsVuln): string {
  const headerLines = [
    `Package: ${vuln.packageName}@${vuln.installedVersion}`,
    vuln.cveId ? `CVE: ${vuln.cveId}` : null,
    vuln.fixedIn ? `Fixed in: ${vuln.fixedIn}` : null,
  ].filter(Boolean);

  const header = headerLines.join("\n");
  const details = vuln.description.trim();
  if (!details) {
    return header;
  }

  const combined = `${header}\n\n${details}`;
  if (combined.length <= MAX_DEP_DESCRIPTION_LENGTH) {
    return combined;
  }

  const maxBodyLength =
    MAX_DEP_DESCRIPTION_LENGTH - header.length - 2 - TRUNCATION_NOTICE.length;
  if (maxBodyLength <= 0) {
    return header.slice(0, MAX_DEP_DESCRIPTION_LENGTH);
  }
  return `${header}\n\n${details.slice(0, maxBodyLength)}${TRUNCATION_NOTICE}`;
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
      if (isLowerBranchOpenRangeFalsePositive(vuln, dep.name, dep.version)) {
        continue;
      }
      const fixed = fixedVersion(vuln, dep.name, dep.version);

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

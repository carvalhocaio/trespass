export interface PackageManifest {
  content: string;
  path: string;
  type: "npm" | "python" | "go" | "cargo" | "composer";
}

export type OsvEcosystem = "npm" | "PyPI" | "Go" | "crates.io";
export type FindingEcosystem = "npm" | "python" | "go" | "cargo";

export interface ParsedDependency {
  ecosystem: OsvEcosystem;
  findingEcosystem: FindingEcosystem;
  manifestPath: string;
  name: string;
  version: string;
}

const NPM_VERSION_STRIP_RE = /^[^\d]*/;
const NON_SEMVER_SPEC_RE =
  /^(?:workspace:|catalog:|file:|link:|git\+|https?:)/i;
const PY_DEP_RE =
  /^([A-Za-z0-9_.-]+)\s*(?:\[[^\]]+\])?\s*[>=<!~^]+\s*([A-Za-z0-9._*]+)/;
const PNPM_KEY_RE = /^['"]?\/?((?:@[^/@]+\/)?[^/@:\s(]+)@([^(\s:'"]+)/;
const YARN_HEADER_RE = /^['"]?((?:@[^/@\s,]+\/)?[^/@\s,:"]+)@/;
const YARN_VERSION_RE = /^\s+version(?::\s*["']?|\s+["'])([^"'\s]+)["']?/;
const TOML_SECTION_RE = /^\[([^\]]+)\]/;
const TOML_KV_STRING_RE = /^(name|version)\s*=\s*"([^"]+)"/;
const TOML_ARRAY_STR_RE = /"([^"]+)"/g;
const GO_REQUIRE_SINGLE_RE = /^require\s+([^\s]+)\s+(v[^\s]+)/;
const GO_REQUIRE_BLOCK_START_RE = /^require\s*\(/;
const GO_MODULE_LINE_RE = /^([^\s]+)\s+(v[^\s]+)/;
const INLINE_COMMENT_RE = /\s*\/\/.*$/;

function manifestDir(path: string): string {
  const slashIdx = path.lastIndexOf("/");
  return slashIdx === -1 ? "" : path.slice(0, slashIdx);
}

function manifestBasename(path: string): string {
  const slashIdx = path.lastIndexOf("/");
  return slashIdx === -1 ? path : path.slice(slashIdx + 1);
}

function makeDep(
  name: string,
  version: string,
  ecosystem: OsvEcosystem,
  findingEcosystem: FindingEcosystem,
  manifestPath: string
): ParsedDependency {
  return { name, version, ecosystem, findingEcosystem, manifestPath };
}

export function parsePackageJsonDeps(
  content: string,
  manifestPath = "package.json"
): ParsedDependency[] {
  try {
    const pkg = JSON.parse(content) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const all = { ...pkg.dependencies, ...pkg.devDependencies };
    const deps: ParsedDependency[] = [];

    for (const [name, rawVersion] of Object.entries(all)) {
      if (NON_SEMVER_SPEC_RE.test(rawVersion)) {
        continue;
      }
      const version = rawVersion.replace(NPM_VERSION_STRIP_RE, "");
      if (version) {
        deps.push(makeDep(name, version, "npm", "npm", manifestPath));
      }
    }
    return deps;
  } catch {
    return [];
  }
}

interface PackageLockV1Entry {
  dependencies?: Record<string, PackageLockV1Entry>;
  version?: string;
}

function collectLockV1Deps(
  entries: Record<string, PackageLockV1Entry>,
  manifestPath: string,
  out: ParsedDependency[]
): void {
  for (const [name, entry] of Object.entries(entries)) {
    if (entry.version) {
      out.push(makeDep(name, entry.version, "npm", "npm", manifestPath));
    }
    if (entry.dependencies) {
      collectLockV1Deps(entry.dependencies, manifestPath, out);
    }
  }
}

export function parsePackageLockJson(
  content: string,
  manifestPath = "package-lock.json"
): ParsedDependency[] {
  try {
    const parsed = JSON.parse(content) as {
      dependencies?: Record<string, PackageLockV1Entry>;
      packages?: Record<string, { link?: boolean; version?: string }>;
    };
    const deps: ParsedDependency[] = [];

    if (parsed.packages) {
      for (const [pkgPath, meta] of Object.entries(parsed.packages)) {
        if (!pkgPath || meta.link || !meta.version) {
          continue;
        }
        const marker = "node_modules/";
        const lastIdx = pkgPath.lastIndexOf(marker);
        const name =
          lastIdx === -1 ? pkgPath : pkgPath.slice(lastIdx + marker.length);
        if (name) {
          deps.push(makeDep(name, meta.version, "npm", "npm", manifestPath));
        }
      }
      return deps;
    }

    if (parsed.dependencies) {
      collectLockV1Deps(parsed.dependencies, manifestPath, deps);
    }
    return deps;
  } catch {
    return [];
  }
}

export function parsePnpmLockYaml(
  content: string,
  manifestPath = "pnpm-lock.yaml"
): ParsedDependency[] {
  const deps: ParsedDependency[] = [];
  let inPackages = false;

  for (const line of content.split("\n")) {
    if (!line.trim() || line.trimStart().startsWith("#")) {
      continue;
    }
    if (!line.startsWith(" ")) {
      inPackages = line.startsWith("packages:");
      continue;
    }
    if (!(inPackages && line.startsWith("  ")) || line.startsWith("    ")) {
      continue;
    }
    const match = PNPM_KEY_RE.exec(line.trimStart());
    if (match?.[1] && match[2]) {
      deps.push(makeDep(match[1], match[2], "npm", "npm", manifestPath));
    }
  }

  return deps;
}

export function parseYarnLock(
  content: string,
  manifestPath = "yarn.lock"
): ParsedDependency[] {
  const deps: ParsedDependency[] = [];
  let currentName: string | null = null;

  for (const line of content.split("\n")) {
    if (!line.trim() || line.startsWith("#")) {
      continue;
    }
    if (!line.startsWith(" ")) {
      if (line.startsWith("__metadata")) {
        currentName = null;
        continue;
      }
      const match = YARN_HEADER_RE.exec(line);
      currentName = match?.[1] ?? null;
      continue;
    }
    if (!currentName) {
      continue;
    }
    const verMatch = YARN_VERSION_RE.exec(line);
    if (verMatch?.[1]) {
      deps.push(makeDep(currentName, verMatch[1], "npm", "npm", manifestPath));
      currentName = null;
    }
  }

  return deps;
}

export function parseRequirementsTxtDeps(
  content: string,
  manifestPath = "requirements.txt"
): ParsedDependency[] {
  const deps: ParsedDependency[] = [];
  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("-")) {
      continue;
    }
    const match = PY_DEP_RE.exec(line);
    if (match?.[1] && match[2]) {
      deps.push(makeDep(match[1], match[2], "PyPI", "python", manifestPath));
    }
  }
  return deps;
}

export function parsePyprojectToml(
  content: string,
  manifestPath = "pyproject.toml"
): ParsedDependency[] {
  const deps: ParsedDependency[] = [];
  let section = "";
  let inDepsArray = false;

  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const secMatch = TOML_SECTION_RE.exec(line);
    if (secMatch?.[1]) {
      section = secMatch[1];
      inDepsArray = false;
      continue;
    }
    if (section !== "project") {
      continue;
    }
    if (line.startsWith("dependencies") && line.includes("[")) {
      inDepsArray = !line.includes("]");
      extractTomlArrayDeps(line, manifestPath, deps);
      continue;
    }
    if (inDepsArray) {
      extractTomlArrayDeps(line, manifestPath, deps);
      if (line.includes("]")) {
        inDepsArray = false;
      }
    }
  }

  return deps;
}

function extractTomlArrayDeps(
  line: string,
  manifestPath: string,
  out: ParsedDependency[]
): void {
  TOML_ARRAY_STR_RE.lastIndex = 0;
  for (const match of line.matchAll(TOML_ARRAY_STR_RE)) {
    const depMatch = PY_DEP_RE.exec((match[1] ?? "").trim());
    if (depMatch?.[1] && depMatch[2]) {
      out.push(
        makeDep(depMatch[1], depMatch[2], "PyPI", "python", manifestPath)
      );
    }
  }
}

export function parseTomlPackageBlocks(
  content: string,
  ecosystem: "PyPI" | "crates.io",
  findingEcosystem: "python" | "cargo",
  manifestPath: string
): ParsedDependency[] {
  const deps: ParsedDependency[] = [];
  let inPackage = false;
  let pkgName: string | null = null;
  let pkgVersion: string | null = null;

  const flush = () => {
    if (pkgName && pkgVersion) {
      deps.push(
        makeDep(pkgName, pkgVersion, ecosystem, findingEcosystem, manifestPath)
      );
    }
    pkgName = null;
    pkgVersion = null;
  };

  for (const rawLine of content.split("\n")) {
    const line = rawLine.trim();
    if (line === "[[package]]") {
      flush();
      inPackage = true;
      continue;
    }
    if (line.startsWith("[")) {
      flush();
      inPackage = false;
      continue;
    }
    if (!inPackage) {
      continue;
    }
    const kv = TOML_KV_STRING_RE.exec(line);
    if (kv?.[1] === "name") {
      pkgName = kv[2] ?? null;
    } else if (kv?.[1] === "version") {
      pkgVersion = kv[2] ?? null;
    }
  }
  flush();

  return deps;
}

export function parseGoMod(
  content: string,
  manifestPath = "go.mod"
): ParsedDependency[] {
  const deps: ParsedDependency[] = [];
  let inBlock = false;

  for (const rawLine of content.split("\n")) {
    const line = rawLine.replace(INLINE_COMMENT_RE, "").trim();
    if (!line) {
      continue;
    }
    if (inBlock) {
      if (line === ")") {
        inBlock = false;
        continue;
      }
      const modMatch = GO_MODULE_LINE_RE.exec(line);
      if (modMatch?.[1] && modMatch[2]) {
        deps.push(makeDep(modMatch[1], modMatch[2], "Go", "go", manifestPath));
      }
      continue;
    }
    if (GO_REQUIRE_BLOCK_START_RE.test(line)) {
      inBlock = true;
      continue;
    }
    const singleMatch = GO_REQUIRE_SINGLE_RE.exec(line);
    if (singleMatch?.[1] && singleMatch[2]) {
      deps.push(
        makeDep(singleMatch[1], singleMatch[2], "Go", "go", manifestPath)
      );
    }
  }

  return deps;
}

const parsePyLock = (content: string, path: string) =>
  parseTomlPackageBlocks(content, "PyPI", "python", path);

const PARSERS_BY_BASENAME: Record<
  string,
  (content: string, path: string) => ParsedDependency[]
> = {
  "package-lock.json": parsePackageLockJson,
  "pnpm-lock.yaml": parsePnpmLockYaml,
  "yarn.lock": parseYarnLock,
  "package.json": parsePackageJsonDeps,
  "requirements.txt": parseRequirementsTxtDeps,
  "pyproject.toml": parsePyprojectToml,
  "uv.lock": parsePyLock,
  "poetry.lock": parsePyLock,
  "go.mod": parseGoMod,
  "Cargo.lock": (content, path) =>
    parseTomlPackageBlocks(content, "crates.io", "cargo", path),
};

const NPM_LOCKFILES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
]);
const PY_LOCKFILES = new Set(["uv.lock", "poetry.lock"]);

function hasAncestorLockfile(
  manifests: PackageManifest[],
  dir: string,
  lockNames: Set<string>
): boolean {
  let current: string | null = dir;
  while (current !== null) {
    if (
      manifests.some(
        (m) =>
          manifestDir(m.path) === current &&
          lockNames.has(manifestBasename(m.path))
      )
    ) {
      return true;
    }
    if (current === "") {
      break;
    }
    const slashIdx = current.lastIndexOf("/");
    current = slashIdx === -1 ? "" : current.slice(0, slashIdx);
  }
  return false;
}

/**
 * Parses all supported dependency manifests and lockfiles, preferring
 * resolved lockfiles over loose manifests in the same directory and
 * deduplicating identical `(ecosystem, name, version)` tuples.
 */
export function extractDependenciesFromManifests(
  manifests: PackageManifest[]
): ParsedDependency[] {
  const seen = new Set<string>();
  const results: ParsedDependency[] = [];

  for (const manifest of manifests) {
    const base = manifestBasename(manifest.path);
    const dir = manifestDir(manifest.path);

    if (
      base === "package.json" &&
      hasAncestorLockfile(manifests, dir, NPM_LOCKFILES)
    ) {
      continue;
    }
    if (
      base === "pyproject.toml" &&
      hasAncestorLockfile(manifests, dir, PY_LOCKFILES)
    ) {
      continue;
    }

    const parser = PARSERS_BY_BASENAME[base];
    if (!parser) {
      continue;
    }

    for (const dep of parser(manifest.content, manifest.path)) {
      const key = `${dep.ecosystem}:${dep.name}@${dep.version}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      results.push(dep);
    }
  }

  return results;
}

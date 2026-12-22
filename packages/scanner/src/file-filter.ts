import type { PackageManifest } from "./lockfile-parsers";
import { isRepoConfigFile } from "./repo-config";

export const SCANNABLE_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "go",
  "rb",
  "php",
  "java",
  "env",
  "yaml",
  "yml",
  "json",
  "toml",
  "sh",
  "bash",
  "vue",
  "svelte",
  "html",
  "dockerfile",
]);

export const SKIP_PATH_PATTERNS = [
  /node_modules\//,
  /\.git\//,
  /dist\//,
  /build\//,
  /\.next\//,
  /\.nuxt\//,
  /\.output\//,
  /coverage\//,
  /\.cache\//,
  /vendor\//,
  /__pycache__\//,
  /\.venv\//,
  /venv\//,
];

const NPM_MANIFEST_NAMES = new Set([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
]);

const PYTHON_MANIFEST_NAMES = new Set([
  "requirements.txt",
  "pyproject.toml",
  "uv.lock",
  "poetry.lock",
]);

/**
 * Returns true if the path lies inside a vendor, build, or VCS directory.
 */
export function isSkippedPath(path: string): boolean {
  return SKIP_PATH_PATTERNS.some((p) => p.test(path));
}

/**
 * Returns true if a file should be scanned by static code/secret/AI detectors.
 */
export function shouldScanFile(path: string): boolean {
  if (isRepoConfigFile(path) || isSkippedPath(path)) {
    return false;
  }
  const base = path.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? "";
  if (base === "dockerfile" || base.startsWith("dockerfile.")) {
    return true;
  }
  const ext = base.split(".").pop() ?? "";
  return SCANNABLE_EXTENSIONS.has(ext);
}

/**
 * Identifies dependency manifest or lockfile ecosystems by basename.
 */
export function detectManifestType(
  path: string
): PackageManifest["type"] | null {
  const base = path.split("/").pop() ?? "";
  if (NPM_MANIFEST_NAMES.has(base)) {
    return "npm";
  }
  if (PYTHON_MANIFEST_NAMES.has(base)) {
    return "python";
  }
  if (base === "go.mod") {
    return "go";
  }
  if (base === "Cargo.lock") {
    return "cargo";
  }
  return null;
}

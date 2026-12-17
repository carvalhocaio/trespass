export type { Octokit } from "@octokit/rest";

import { retry } from "@octokit/plugin-retry";
import { throttling } from "@octokit/plugin-throttling";
import { Octokit } from "@octokit/rest";
import {
  type ExtractTarOptions,
  type ExtractTarResult,
  extractTarGz,
} from "./tar";

export interface RepoInfo {
  defaultBranch: string;
  description: string | null;
  fullName: string;
  githubId: number;
  htmlUrl: string;
  isPrivate: boolean;
  language: string | null;
  name: string;
  pushedAt: string | null;
  updatedAt: string | null;
}

export interface TreeEntry {
  path: string;
  sha: string;
  size?: number;
  type: "blob" | "tree";
}

export interface PackageManifest {
  content: string;
  path: string;
  type: "npm" | "python" | "go" | "cargo" | "composer";
}

/**
 * Thrown when the GitHub API fails for any reason other than a missing
 * resource. Carries the HTTP status when the failure came from a response,
 * and always keeps the original error as `cause`.
 */
export class GitHubApiError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null, cause: unknown) {
    super(message, { cause });
    this.name = "GitHubApiError";
    this.status = status;
  }
}

const HTTP_STATUS_NOT_FOUND = 404;

/** Reads the HTTP status off an Octokit `RequestError`-shaped value. */
function readHttpStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  if (!("status" in error)) {
    return null;
  }
  const { status } = error;
  return typeof status === "number" ? status : null;
}

function isNotFound(error: unknown): boolean {
  return readHttpStatus(error) === HTTP_STATUS_NOT_FOUND;
}

function asGitHubApiError(error: unknown, operation: string): GitHubApiError {
  const status = readHttpStatus(error);
  const reason = error instanceof Error ? error.message : String(error);
  const statusLabel = status === null ? "no response" : `status ${status}`;
  return new GitHubApiError(
    `GitHub API failed on ${operation} (${statusLabel}): ${reason}`,
    status,
    error
  );
}

const USER_AGENT = "trespass/1.0";
const REQUEST_TIMEOUT_MS = 30_000;
/** Retries for transient failures (network errors, 5xx), per request. */
const MAX_REQUEST_RETRIES = 3;
/** Retries granted after a primary or secondary rate limit is hit. */
const MAX_THROTTLE_RETRIES = 2;

interface ThrottleContext {
  limitKind: string;
  log: {
    error: (message: string) => unknown;
    warn: (message: string) => unknown;
  };
  request: { method: string; url: string };
  retryAfter: number;
  retryCount: number;
}

/**
 * Grants a bounded number of retries after a rate limit. Both outcomes are
 * logged — a throttled request is never dropped silently.
 */
function shouldRetryThrottled(context: ThrottleContext): boolean {
  const { limitKind, log, request, retryAfter, retryCount } = context;
  const target = `${request.method} ${request.url}`;

  if (retryCount < MAX_THROTTLE_RETRIES) {
    log.warn(
      `${limitKind} hit on ${target} — retrying in ${retryAfter}s ` +
        `(attempt ${retryCount + 1}/${MAX_THROTTLE_RETRIES})`
    );
    return true;
  }

  log.error(
    `${limitKind} hit on ${target} — giving up after ` +
      `${MAX_THROTTLE_RETRIES} retries`
  );
  return false;
}

const ResilientOctokit = Octokit.plugin(retry, throttling);

/**
 * Creates an Octokit REST client authenticated with the user's PAT.
 * The PAT is decrypted by the caller immediately before use and never stored.
 * Transient failures are retried and rate limits are respected, both bounded.
 */
export function createOctokit(pat: string): Octokit {
  return new ResilientOctokit({
    auth: pat,
    userAgent: USER_AGENT,
    request: {
      // Octokit's native-fetch transport ignores `request.timeout` — only an
      // AbortSignal actually bounds the request.
      fetch: (url: string, opts: RequestInit) =>
        fetch(url, {
          ...opts,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }),
    },
    retry: { retries: MAX_REQUEST_RETRIES },
    throttle: {
      onRateLimit: (retryAfter, options, client, retryCount) =>
        shouldRetryThrottled({
          limitKind: "Primary rate limit",
          log: client.log,
          request: options,
          retryAfter,
          retryCount,
        }),
      onSecondaryRateLimit: (retryAfter, options, client, retryCount) =>
        shouldRetryThrottled({
          limitKind: "Secondary rate limit",
          log: client.log,
          request: options,
          retryAfter,
          retryCount,
        }),
    },
  });
}

/**
 * Lists all repositories accessible to the authenticated user.
 * Uses `visibility: "all"` by default (includes private repos when using a PAT
 * with `repo` scope); pass `{ visibility: "public" }` when syncing with an
 * OAuth login token that only has public read access.
 */
export async function listUserRepos(
  octokit: Octokit,
  options?: { visibility?: "all" | "public" }
): Promise<RepoInfo[]> {
  const repos: RepoInfo[] = [];
  const visibility = options?.visibility ?? "all";
  let page = 1;

  while (true) {
    const { data } = await octokit.rest.repos.listForAuthenticatedUser({
      per_page: 100,
      page,
      sort: "pushed",
      affiliation: "owner,collaborator,organization_member",
      visibility,
    });

    for (const repo of data) {
      repos.push({
        githubId: repo.id,
        name: repo.name,
        fullName: repo.full_name,
        description: repo.description ?? null,
        isPrivate: repo.private,
        defaultBranch: repo.default_branch,
        language: repo.language ?? null,
        htmlUrl: repo.html_url,
        pushedAt: repo.pushed_at ?? null,
        updatedAt: repo.updated_at ?? null,
      });
    }

    if (data.length < 100) {
      break;
    }
    page++;
  }

  return repos;
}

/**
 * Returns the full file tree of a repository at the given ref (branch/sha).
 * Uses the recursive trees API — one request for the full tree.
 */
export async function getFileTree(
  octokit: Octokit,
  owner: string,
  repo: string,
  ref: string
): Promise<TreeEntry[]> {
  const { data } = await octokit.rest.git.getTree({
    owner,
    repo,
    tree_sha: ref,
    recursive: "true",
  });

  return (data.tree ?? [])
    .filter(
      (e): e is typeof e & { path: string; type: "blob" | "tree" } =>
        e.path !== undefined && (e.type === "blob" || e.type === "tree")
    )
    .map((e) => ({
      path: e.path,
      type: e.type,
      sha: e.sha ?? "",
      size: e.size,
    }));
}

/**
 * Returns the decoded content of a single file.
 * Returns null if the file is absent, too large (>1 MB) or binary.
 * Throws GitHubApiError on any other API failure — an unreadable file must
 * not be mistaken for an absent one.
 */
export async function getFileContent(
  octokit: Octokit,
  owner: string,
  repo: string,
  path: string
): Promise<string | null> {
  try {
    const { data } = await octokit.rest.repos.getContent({
      owner,
      repo,
      path,
    });

    if (Array.isArray(data) || data.type !== "file") {
      return null;
    }
    if (!data.content) {
      return null;
    }
    // GitHub returns base64-encoded content with newlines
    return Buffer.from(data.content, "base64").toString("utf8");
  } catch (error) {
    if (isNotFound(error)) {
      return null;
    }
    throw asGitHubApiError(error, `getContent ${owner}/${repo}:${path}`);
  }
}

const MANIFEST_PATHS: Record<PackageManifest["type"], string[]> = {
  npm: ["package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"],
  python: [
    "requirements.txt",
    "Pipfile",
    "pyproject.toml",
    "setup.py",
    "uv.lock",
    "poetry.lock",
  ],
  go: ["go.mod", "go.sum"],
  cargo: ["Cargo.toml", "Cargo.lock"],
  composer: ["composer.json", "composer.lock"],
};

export const MANIFEST_BASENAMES = new Map<string, PackageManifest["type"]>(
  Object.entries(MANIFEST_PATHS).flatMap(([type, names]) =>
    names.map((name) => [name, type as PackageManifest["type"]] as const)
  )
);

/**
 * Returns the package ecosystem when `filePath` is a supported dependency
 * manifest or lockfile at any directory depth.
 */
export function detectManifestType(
  filePath: string
): PackageManifest["type"] | null {
  const slashIdx = filePath.lastIndexOf("/");
  const baseName = slashIdx === -1 ? filePath : filePath.slice(slashIdx + 1);
  return MANIFEST_BASENAMES.get(baseName) ?? null;
}

function toUint8Array(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  throw new GitHubApiError(
    "GitHub API returned an unexpected archive payload",
    null,
    data
  );
}

/**
 * Downloads and extracts a repository's tarball archive in a single API call.
 * Throws {@link ArchiveLimitError} if size limits are exceeded, or
 * {@link GitHubApiError} if the GitHub request itself fails.
 */
export async function downloadRepoArchive(
  octokit: Octokit,
  owner: string,
  repo: string,
  ref: string,
  options: ExtractTarOptions = {}
): Promise<ExtractTarResult> {
  let raw: unknown;
  try {
    const res = await octokit.rest.repos.downloadTarballArchive({
      owner,
      repo,
      ref,
    });
    raw = res.data;
  } catch (error) {
    throw asGitHubApiError(
      error,
      `downloadTarballArchive ${owner}/${repo}@${ref}`
    );
  }

  return extractTarGz(toUint8Array(raw), options);
}

/**
 * Fetches all dependency manifest files present in the repository root.
 * Pass `knownPaths` (from getFileTree) to skip 404s for absent manifests.
 */
export async function getPackageManifests(
  octokit: Octokit,
  owner: string,
  repo: string,
  knownPaths?: Set<string>
): Promise<PackageManifest[]> {
  const manifests: PackageManifest[] = [];

  for (const [type, paths] of Object.entries(MANIFEST_PATHS) as [
    PackageManifest["type"],
    string[],
  ][]) {
    for (const path of paths) {
      if (knownPaths && !knownPaths.has(path)) {
        continue;
      }
      let content: string | null;
      try {
        content = await getFileContent(octokit, owner, repo, path);
      } catch {
        // getFileContent only ever throws GitHubApiError here (see its own
        // contract above) — a single unreadable manifest (rate limit,
        // transient 5xx) must not abort auditing for every other manifest.
        continue;
      }
      if (content !== null) {
        manifests.push({ type, path, content });
      }
    }
  }

  return manifests;
}

export interface DuplicateIssueResult {
  duplicate: boolean;
  isOpen: boolean | null;
  issueNumber: number | null;
  issueUrl: string | null;
}

const NO_DUPLICATE_ISSUE: DuplicateIssueResult = Object.freeze({
  duplicate: false,
  isOpen: null,
  issueNumber: null,
  issueUrl: null,
});

/**
 * Looks for an existing issue with the exact same title.
 * Throws GitHubApiError when the search fails — a failed lookup must not be
 * reported as "no duplicate", otherwise duplicated issues get created.
 */
export async function checkForDuplicateIssue(
  octokit: Octokit,
  owner: string,
  repo: string,
  title: string
): Promise<DuplicateIssueResult> {
  try {
    // Use Search API with is:issue to exclude PRs. listForRepo returns issues
    // and PRs mixed, so with many PRs the first page misses old issues.
    // Strip quotes from the user-supplied title so it cannot close the
    // phrase and append arbitrary search qualifiers to the query.
    const safeTitle = title.replaceAll('"', "");
    const { data } = await octokit.rest.search.issuesAndPullRequests({
      q: `repo:${owner}/${repo} is:issue "${safeTitle}"`,
      per_page: 10,
      sort: "created",
      order: "desc",
    });
    const match = data.items.find((issue) => issue.title === title);
    if (match) {
      return {
        duplicate: true,
        isOpen: match.state === "open",
        issueNumber: match.number,
        issueUrl: match.html_url,
      };
    }
    return NO_DUPLICATE_ISSUE;
  } catch (error) {
    if (isNotFound(error)) {
      return NO_DUPLICATE_ISSUE;
    }
    throw asGitHubApiError(error, `searchIssues ${owner}/${repo}`);
  }
}

import { gzipSync } from "node:zlib";
import type { Octokit } from "@octokit/rest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkForDuplicateIssue,
  createOctokit,
  detectManifestType,
  downloadRepoArchive,
  GitHubApiError,
  getFileContent,
  getFileTree,
  getPackageManifests,
  listUserRepos,
} from "./index";
import { ArchiveLimitError } from "./tar";

const octokitMock = vi.hoisted(() => {
  const octokitConstructor = vi.fn();
  return Object.assign(octokitConstructor, {
    plugin: vi.fn(() => octokitConstructor),
  });
});

vi.mock("@octokit/rest", () => ({
  Octokit: octokitMock,
}));

const HTTP_STATUS_NOT_FOUND = 404;
const HTTP_STATUS_UNAUTHORIZED = 401;
const HTTP_STATUS_SERVER_ERROR = 500;

function httpError(status: number, message = "GitHub failure"): Error {
  return Object.assign(new Error(message), { status });
}

type ThrottleHandler = (
  retryAfter: number,
  request: { method: string; url: string },
  client: { log: { error: FnMock; warn: FnMock } },
  retryCount: number
) => boolean;

type FnMock = ReturnType<typeof vi.fn>;

interface FakeOctokit {
  rest: {
    repos: {
      downloadTarballArchive: FnMock;
      listForAuthenticatedUser: FnMock;
      getContent: FnMock;
    };
    git: { getTree: FnMock };
    search: { issuesAndPullRequests: FnMock };
  };
}

function makeOctokit(): FakeOctokit {
  return {
    rest: {
      repos: {
        downloadTarballArchive: vi.fn(),
        listForAuthenticatedUser: vi.fn(),
        getContent: vi.fn(),
      },
      git: { getTree: vi.fn() },
      search: { issuesAndPullRequests: vi.fn() },
    },
  };
}

function asOctokit(fake: FakeOctokit): Octokit {
  return fake as unknown as Octokit;
}

function makeRawRepo(overrides: Record<string, unknown> = {}) {
  return {
    id: 42,
    name: "trespass",
    full_name: "acme/trespass",
    description: "scanner",
    private: true,
    default_branch: "main",
    language: "TypeScript",
    html_url: "https://github.com/acme/trespass",
    pushed_at: "2026-12-10T10:00:00Z",
    updated_at: "2026-12-11T10:00:00Z",
    ...overrides,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("createOctokit", () => {
  it("constructs Octokit with the PAT and trespass user agent", () => {
    createOctokit("ghp_secret");

    expect(octokitMock).toHaveBeenCalledWith(
      expect.objectContaining({
        auth: "ghp_secret",
        userAgent: "trespass/1.0",
      })
    );
  });

  it("configures a request timeout, retries and throttling handlers", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("ok"));
    createOctokit("ghp_secret");

    const [options] = octokitMock.mock.calls[0] as [
      {
        request: { fetch: typeof fetch };
        retry: { retries: number };
        throttle: {
          onRateLimit: unknown;
          onSecondaryRateLimit: unknown;
        };
      },
    ];

    // Octokit's native-fetch transport ignores `request.timeout` — only a
    // custom `fetch` that attaches an AbortSignal actually bounds requests.
    await options.request.fetch("https://api.github.com/", {});
    const [, requestInit] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(requestInit.signal).toBeInstanceOf(AbortSignal);

    expect(options.retry.retries).toBeGreaterThan(0);
    expect(options.throttle.onRateLimit).toBeTypeOf("function");
    expect(options.throttle.onSecondaryRateLimit).toBeTypeOf("function");
  });

  it.each([
    "onRateLimit",
    "onSecondaryRateLimit",
  ] as const)("%s retries up to the bound, then gives up", (handlerName) => {
    createOctokit("ghp_secret");

    const [options] = octokitMock.mock.calls[0] as [
      { throttle: Record<typeof handlerName, ThrottleHandler> },
    ];
    const handler = options.throttle[handlerName];
    const log = { error: vi.fn(), warn: vi.fn() };
    const request = { method: "GET", url: "/repos/acme/repo" };
    const client = { log };

    expect(handler(1, request, client, 0)).toBe(true);
    expect(handler(1, request, client, 2)).toBe(false);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledTimes(1);
  });
});

describe("listUserRepos", () => {
  it("maps a single page of repos to RepoInfo", async () => {
    const fake = makeOctokit();
    fake.rest.repos.listForAuthenticatedUser.mockResolvedValueOnce({
      data: [makeRawRepo()],
    });

    const result = await listUserRepos(asOctokit(fake));

    expect(fake.rest.repos.listForAuthenticatedUser).toHaveBeenCalledTimes(1);
    expect(
      fake.rest.repos.listForAuthenticatedUser.mock.calls[0][0]
    ).toMatchObject({ sort: "pushed" });
    expect(result).toEqual([
      {
        githubId: 42,
        name: "trespass",
        fullName: "acme/trespass",
        description: "scanner",
        isPrivate: true,
        defaultBranch: "main",
        language: "TypeScript",
        htmlUrl: "https://github.com/acme/trespass",
        pushedAt: "2026-12-10T10:00:00Z",
        updatedAt: "2026-12-11T10:00:00Z",
      },
    ]);
  });

  it("defaults absent description and language to null", async () => {
    const fake = makeOctokit();
    fake.rest.repos.listForAuthenticatedUser.mockResolvedValueOnce({
      data: [
        makeRawRepo({
          description: null,
          language: null,
          pushed_at: null,
          updated_at: null,
        }),
      ],
    });

    const [repo] = await listUserRepos(asOctokit(fake));

    expect(repo.description).toBeNull();
    expect(repo.language).toBeNull();
    expect(repo.pushedAt).toBeNull();
    expect(repo.updatedAt).toBeNull();
  });

  it("paginates while a page returns exactly 100 items", async () => {
    const fake = makeOctokit();
    const fullPage = Array.from({ length: 100 }, (_, i) =>
      makeRawRepo({ id: i, name: `repo-${i}` })
    );
    fake.rest.repos.listForAuthenticatedUser
      .mockResolvedValueOnce({ data: fullPage })
      .mockResolvedValueOnce({ data: [makeRawRepo({ id: 999 })] });

    const result = await listUserRepos(asOctokit(fake));

    expect(fake.rest.repos.listForAuthenticatedUser).toHaveBeenCalledTimes(2);
    expect(
      fake.rest.repos.listForAuthenticatedUser.mock.calls[0][0]
    ).toMatchObject({ page: 1 });
    expect(
      fake.rest.repos.listForAuthenticatedUser.mock.calls[1][0]
    ).toMatchObject({ page: 2 });
    expect(result).toHaveLength(101);
  });

  it("returns an empty array when the user has no repos", async () => {
    const fake = makeOctokit();
    fake.rest.repos.listForAuthenticatedUser.mockResolvedValueOnce({
      data: [],
    });

    const result = await listUserRepos(asOctokit(fake));

    expect(fake.rest.repos.listForAuthenticatedUser).toHaveBeenCalledTimes(1);
    expect(
      fake.rest.repos.listForAuthenticatedUser.mock.calls[0][0]
    ).toMatchObject({ visibility: "all" });
    expect(result).toEqual([]);
  });

  it("passes explicit visibility filter when requested", async () => {
    const fake = makeOctokit();
    fake.rest.repos.listForAuthenticatedUser.mockResolvedValueOnce({
      data: [makeRawRepo({ private: false })],
    });

    const result = await listUserRepos(asOctokit(fake), {
      visibility: "public",
    });

    expect(
      fake.rest.repos.listForAuthenticatedUser.mock.calls[0][0]
    ).toMatchObject({ visibility: "public" });
    expect(result).toHaveLength(1);
  });
});

describe("getFileTree", () => {
  it("keeps blob and tree entries and defaults missing sha to empty", async () => {
    const fake = makeOctokit();
    fake.rest.git.getTree.mockResolvedValueOnce({
      data: {
        tree: [
          { path: "src/index.ts", type: "blob", sha: "abc", size: 10 },
          { path: "src", type: "tree" },
        ],
      },
    });

    const result = await getFileTree(asOctokit(fake), "acme", "repo", "main");

    expect(result).toEqual([
      { path: "src/index.ts", type: "blob", sha: "abc", size: 10 },
      { path: "src", type: "tree", sha: "", size: undefined },
    ]);
  });

  it("filters entries without a path and non blob/tree types", async () => {
    const fake = makeOctokit();
    fake.rest.git.getTree.mockResolvedValueOnce({
      data: {
        tree: [
          { type: "blob", sha: "no-path" },
          { path: "sub", type: "commit", sha: "c1" },
          { path: "keep.ts", type: "blob", sha: "k1" },
        ],
      },
    });

    const result = await getFileTree(asOctokit(fake), "acme", "repo", "main");

    expect(result).toEqual([
      { path: "keep.ts", type: "blob", sha: "k1", size: undefined },
    ]);
  });

  it("returns an empty array when tree is absent", async () => {
    const fake = makeOctokit();
    fake.rest.git.getTree.mockResolvedValueOnce({ data: {} });

    const result = await getFileTree(asOctokit(fake), "acme", "repo", "main");

    expect(result).toEqual([]);
  });
});

describe("getFileContent", () => {
  it("decodes base64 file content to utf8", async () => {
    const fake = makeOctokit();
    const encoded = Buffer.from("hello world", "utf8").toString("base64");
    fake.rest.repos.getContent.mockResolvedValueOnce({
      data: { type: "file", content: encoded },
    });

    const result = await getFileContent(asOctokit(fake), "acme", "repo", "f");

    expect(result).toBe("hello world");
  });

  it("returns null when data is a directory listing array", async () => {
    const fake = makeOctokit();
    fake.rest.repos.getContent.mockResolvedValueOnce({
      data: [{ type: "file", name: "a" }],
    });

    const result = await getFileContent(asOctokit(fake), "acme", "repo", "f");

    expect(result).toBeNull();
  });

  it("returns null when the entry is not a file", async () => {
    const fake = makeOctokit();
    fake.rest.repos.getContent.mockResolvedValueOnce({
      data: { type: "dir" },
    });

    const result = await getFileContent(asOctokit(fake), "acme", "repo", "d");

    expect(result).toBeNull();
  });

  it("returns null when content is absent", async () => {
    const fake = makeOctokit();
    fake.rest.repos.getContent.mockResolvedValueOnce({
      data: { type: "file", content: "" },
    });

    const result = await getFileContent(asOctokit(fake), "acme", "repo", "f");

    expect(result).toBeNull();
  });

  it("returns null when the file does not exist (404)", async () => {
    const fake = makeOctokit();
    fake.rest.repos.getContent.mockRejectedValueOnce(
      httpError(HTTP_STATUS_NOT_FOUND, "Not Found")
    );

    const result = await getFileContent(asOctokit(fake), "acme", "repo", "f");

    expect(result).toBeNull();
  });

  it("throws GitHubApiError when the API fails with a non-404 status", async () => {
    const fake = makeOctokit();
    const cause = httpError(HTTP_STATUS_UNAUTHORIZED, "Bad credentials");
    fake.rest.repos.getContent.mockRejectedValueOnce(cause);

    const promise = getFileContent(asOctokit(fake), "acme", "repo", "f");

    await expect(promise).rejects.toBeInstanceOf(GitHubApiError);
    await expect(promise).rejects.toMatchObject({
      status: HTTP_STATUS_UNAUTHORIZED,
      cause,
    });
  });

  it.each([
    ["an Error without status", new Error("ECONNRESET")],
    ["a non-object rejection", "socket hang up"],
    ["a null rejection", null],
    ["a non-numeric status", { status: "500" }],
  ])("throws GitHubApiError with a null status for %s", async (_label, rejection) => {
    const fake = makeOctokit();
    fake.rest.repos.getContent.mockRejectedValueOnce(rejection);

    const promise = getFileContent(asOctokit(fake), "acme", "repo", "f");

    await expect(promise).rejects.toBeInstanceOf(GitHubApiError);
    await expect(promise).rejects.toMatchObject({ status: null });
  });
});

describe("getPackageManifests", () => {
  const KNOWN_MANIFEST_PATHS = [
    "package.json",
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "requirements.txt",
    "Pipfile",
    "pyproject.toml",
    "setup.py",
    "uv.lock",
    "poetry.lock",
    "go.mod",
    "go.sum",
    "Cargo.toml",
    "Cargo.lock",
    "composer.json",
    "composer.lock",
  ];

  function encode(text: string): string {
    return Buffer.from(text, "utf8").toString("base64");
  }

  it("probes every known manifest path when knownPaths is omitted", async () => {
    const fake = makeOctokit();
    fake.rest.repos.getContent.mockResolvedValue({
      data: { type: "dir" },
    });

    await getPackageManifests(asOctokit(fake), "acme", "repo");

    expect(fake.rest.repos.getContent).toHaveBeenCalledTimes(
      KNOWN_MANIFEST_PATHS.length
    );
    const probedPaths = fake.rest.repos.getContent.mock.calls.map(
      (call) => (call[0] as { path: string }).path
    );
    expect(probedPaths).toEqual(KNOWN_MANIFEST_PATHS);
  });

  it("skips paths not present in knownPaths", async () => {
    const fake = makeOctokit();
    fake.rest.repos.getContent.mockResolvedValue({
      data: { type: "file", content: encode("{}") },
    });
    const knownPaths = new Set(["package.json", "go.mod"]);

    await getPackageManifests(asOctokit(fake), "acme", "repo", knownPaths);

    expect(fake.rest.repos.getContent).toHaveBeenCalledTimes(2);
    const probedPaths = fake.rest.repos.getContent.mock.calls.map(
      (call) => (call[0] as { path: string }).path
    );
    expect(probedPaths).toEqual(["package.json", "go.mod"]);
  });

  it("returns only the found manifests with type, path and content", async () => {
    const fake = makeOctokit();
    fake.rest.repos.getContent.mockImplementation((args: { path: string }) => {
      if (args.path === "package.json") {
        return Promise.resolve({
          data: { type: "file", content: encode('{"name":"x"}') },
        });
      }
      if (args.path === "go.mod") {
        return Promise.resolve({
          data: { type: "file", content: encode("module x") },
        });
      }
      return Promise.reject(httpError(HTTP_STATUS_NOT_FOUND, "Not Found"));
    });

    const result = await getPackageManifests(asOctokit(fake), "acme", "repo");

    expect(result).toEqual([
      { type: "npm", path: "package.json", content: '{"name":"x"}' },
      { type: "go", path: "go.mod", content: "module x" },
    ]);
  });

  it("skips a manifest whose read fails instead of aborting the rest", async () => {
    const fake = makeOctokit();
    fake.rest.repos.getContent.mockRejectedValue(
      httpError(HTTP_STATUS_SERVER_ERROR)
    );

    // A single transient failure (rate limit, 5xx) must not stop dependency
    // auditing from running on every other manifest in the repo.
    await expect(
      getPackageManifests(asOctokit(fake), "acme", "repo")
    ).resolves.toEqual([]);
  });
});

describe("checkForDuplicateIssue", () => {
  it("reports an open duplicate when the title matches", async () => {
    const fake = makeOctokit();
    fake.rest.search.issuesAndPullRequests.mockResolvedValueOnce({
      data: {
        items: [
          {
            title: "Secret leaked",
            state: "open",
            number: 7,
            html_url: "https://github.com/acme/repo/issues/7",
          },
        ],
      },
    });

    const result = await checkForDuplicateIssue(
      asOctokit(fake),
      "acme",
      "repo",
      "Secret leaked"
    );

    expect(result).toEqual({
      duplicate: true,
      isOpen: true,
      issueNumber: 7,
      issueUrl: "https://github.com/acme/repo/issues/7",
    });
  });

  it("marks a matched closed issue as not open", async () => {
    const fake = makeOctokit();
    fake.rest.search.issuesAndPullRequests.mockResolvedValueOnce({
      data: {
        items: [
          {
            title: "Secret leaked",
            state: "closed",
            number: 9,
            html_url: "https://github.com/acme/repo/issues/9",
          },
        ],
      },
    });

    const result = await checkForDuplicateIssue(
      asOctokit(fake),
      "acme",
      "repo",
      "Secret leaked"
    );

    expect(result.duplicate).toBe(true);
    expect(result.isOpen).toBe(false);
    expect(result.issueNumber).toBe(9);
  });

  it("returns a non-duplicate result when no title matches", async () => {
    const fake = makeOctokit();
    fake.rest.search.issuesAndPullRequests.mockResolvedValueOnce({
      data: { items: [{ title: "Unrelated", state: "open", number: 1 }] },
    });

    const result = await checkForDuplicateIssue(
      asOctokit(fake),
      "acme",
      "repo",
      "Secret leaked"
    );

    expect(result).toEqual({
      duplicate: false,
      isOpen: null,
      issueNumber: null,
      issueUrl: null,
    });
  });

  it("returns a non-duplicate result when the search returns 404", async () => {
    const fake = makeOctokit();
    fake.rest.search.issuesAndPullRequests.mockRejectedValueOnce(
      httpError(HTTP_STATUS_NOT_FOUND, "Not Found")
    );

    const result = await checkForDuplicateIssue(
      asOctokit(fake),
      "acme",
      "repo",
      "Secret leaked"
    );

    expect(result).toEqual({
      duplicate: false,
      isOpen: null,
      issueNumber: null,
      issueUrl: null,
    });
  });

  it("throws GitHubApiError when the search API fails", async () => {
    const fake = makeOctokit();
    fake.rest.search.issuesAndPullRequests.mockRejectedValueOnce(
      httpError(HTTP_STATUS_SERVER_ERROR, "rate limited")
    );

    const promise = checkForDuplicateIssue(
      asOctokit(fake),
      "acme",
      "repo",
      "Secret leaked"
    );

    await expect(promise).rejects.toBeInstanceOf(GitHubApiError);
    await expect(promise).rejects.toMatchObject({
      status: HTTP_STATUS_SERVER_ERROR,
    });
  });
});

describe("detectManifestType", () => {
  it("recognizes manifests at root and nested paths", () => {
    expect(detectManifestType("package.json")).toBe("npm");
    expect(detectManifestType("apps/web/pnpm-lock.yaml")).toBe("npm");
    expect(detectManifestType("services/ml/uv.lock")).toBe("python");
    expect(detectManifestType("services/ml/poetry.lock")).toBe("python");
    expect(detectManifestType("cmd/api/go.mod")).toBe("go");
    expect(detectManifestType("crates/core/Cargo.lock")).toBe("cargo");
    expect(detectManifestType("src/index.ts")).toBeNull();
  });
});

describe("downloadRepoArchive", () => {
  function makeSingleFileTarGz(path: string, content: string): Buffer {
    const header = Buffer.alloc(512, 0);
    const body = Buffer.from(content, "utf8");
    header.write(path, 0, 100, "utf8");
    header.write(body.length.toString(8).padStart(11, "0"), 124, 11, "ascii");
    header.write("0", 156, 1, "ascii");
    const pad = (512 - (body.length % 512)) % 512;
    return gzipSync(
      Buffer.concat([header, body, Buffer.alloc(pad), Buffer.alloc(1024)])
    );
  }

  it("extracts Buffer and ArrayBuffer payloads", async () => {
    const gz = makeSingleFileTarGz("acme-repo-deadbeef/src/a.ts", "const a=1;");
    const fake = makeOctokit();
    fake.rest.repos.downloadTarballArchive
      .mockResolvedValueOnce({ data: gz })
      .mockResolvedValueOnce({
        data: gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.byteLength),
      });

    const first = await downloadRepoArchive(
      asOctokit(fake),
      "acme",
      "repo",
      "main"
    );
    const second = await downloadRepoArchive(
      asOctokit(fake),
      "acme",
      "repo",
      "main"
    );

    expect(first.commitSha).toBe("deadbeef");
    expect(first.files[0]?.path).toBe("src/a.ts");
    expect(second.files[0]?.content).toBe("const a=1;");
  });

  it("throws GitHubApiError on unexpected payload types or API failures", async () => {
    const fake = makeOctokit();
    fake.rest.repos.downloadTarballArchive
      .mockResolvedValueOnce({ data: "invalid-string" })
      .mockRejectedValueOnce(httpError(HTTP_STATUS_UNAUTHORIZED, "Bad token"));

    await expect(
      downloadRepoArchive(asOctokit(fake), "acme", "repo", "main")
    ).rejects.toBeInstanceOf(GitHubApiError);

    await expect(
      downloadRepoArchive(asOctokit(fake), "acme", "repo", "main")
    ).rejects.toMatchObject({ status: HTTP_STATUS_UNAUTHORIZED });
  });

  it("rethrows ArchiveLimitError directly when limits are exceeded", async () => {
    const gz = makeSingleFileTarGz("acme-repo-deadbeef/src/a.ts", "const a=1;");
    const fake = makeOctokit();
    fake.rest.repos.downloadTarballArchive.mockResolvedValueOnce({ data: gz });

    await expect(
      downloadRepoArchive(asOctokit(fake), "acme", "repo", "main", {
        maxCompressedBytes: 1,
      })
    ).rejects.toBeInstanceOf(ArchiveLimitError);
  });
});

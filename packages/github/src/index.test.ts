import { Octokit } from "@octokit/rest";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkForDuplicateIssue,
  createOctokit,
  getFileContent,
  getFileTree,
  getPackageManifests,
  listUserRepos,
} from "./index";

vi.mock("@octokit/rest", () => ({
  Octokit: vi.fn(),
}));

type FnMock = ReturnType<typeof vi.fn>;

interface FakeOctokit {
  rest: {
    repos: {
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
    ...overrides,
  };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("createOctokit", () => {
  it("constructs Octokit with the PAT and trespass user agent", () => {
    createOctokit("ghp_secret");

    expect(Octokit).toHaveBeenCalledWith({
      auth: "ghp_secret",
      userAgent: "trespass/1.0",
    });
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
      },
    ]);
  });

  it("defaults absent description and language to null", async () => {
    const fake = makeOctokit();
    fake.rest.repos.listForAuthenticatedUser.mockResolvedValueOnce({
      data: [makeRawRepo({ description: null, language: null })],
    });

    const [repo] = await listUserRepos(asOctokit(fake));

    expect(repo.description).toBeNull();
    expect(repo.language).toBeNull();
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
    expect(result).toEqual([]);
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

  it("returns null when octokit throws (e.g. 404)", async () => {
    const fake = makeOctokit();
    fake.rest.repos.getContent.mockRejectedValueOnce(new Error("Not Found"));

    const result = await getFileContent(asOctokit(fake), "acme", "repo", "f");

    expect(result).toBeNull();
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
      return Promise.reject(new Error("Not Found"));
    });

    const result = await getPackageManifests(asOctokit(fake), "acme", "repo");

    expect(result).toEqual([
      { type: "npm", path: "package.json", content: '{"name":"x"}' },
      { type: "go", path: "go.mod", content: "module x" },
    ]);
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

  it("returns a non-duplicate result when the search API throws", async () => {
    const fake = makeOctokit();
    fake.rest.search.issuesAndPullRequests.mockRejectedValueOnce(
      new Error("rate limited")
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
});

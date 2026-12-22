import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDbMock, type DbMock } from "../helpers/db-mock";
import { TEST_ENV } from "../helpers/env-mock";

const MOCK_USER = { id: "user-1", email: "test@example.com", name: "Test" };
const MOCK_SESSION = { id: "session-1", userId: "user-1" };

const authSpies = vi.hoisted(() => ({
  getAccessToken: vi.fn().mockResolvedValue(null),
}));

vi.mock("@trespass/auth", () => ({
  auth: {
    handler: vi.fn(),
    api: {
      getSession: vi.fn().mockResolvedValue({
        user: MOCK_USER,
        session: MOCK_SESSION,
      }),
      getAccessToken: authSpies.getAccessToken,
    },
  },
}));

vi.mock("@trespass/env/server", () => ({ env: TEST_ENV }));

const cryptoSpies = vi.hoisted(() => ({
  encrypt: vi.fn((value: string) => `enc(${value})`),
  decrypt: vi.fn((value: string) => `dec(${value})`),
}));

vi.mock("@trespass/crypto", () => ({
  createCrypto: vi.fn(() => ({
    encrypt: cryptoSpies.encrypt,
    decrypt: cryptoSpies.decrypt,
  })),
}));

// Mirrors @trespass/github's GitHubApiError. Stubbed rather than imported
// for real so this suite never loads Octokit.
const githubSpies = vi.hoisted(() => {
  class GitHubApiError extends Error {
    readonly status: number | null;

    constructor(message: string, status: number | null, cause: unknown) {
      super(message, { cause });
      this.name = "GitHubApiError";
      this.status = status;
    }
  }

  return {
    GitHubApiError,
    createOctokit: vi.fn(() => ({ token: "octokit" })),
    checkForDuplicateIssue: vi.fn(),
  };
});

vi.mock("@trespass/github", () => ({
  GitHubApiError: githubSpies.GitHubApiError,
  createOctokit: githubSpies.createOctokit,
  checkForDuplicateIssue: githubSpies.checkForDuplicateIssue,
}));

const { GitHubApiError } = githubSpies;

const OWNED_REPO = { id: "repo-1", isPrivate: false };
const OWNED_PRIVATE_REPO = { id: "repo-2", isPrivate: true };

const dbHolder = vi.hoisted(() => ({
  db: undefined as DbMock | undefined,
}));

vi.mock("@server/lib/github-account", () => ({
  findGitHubAccountId: vi.fn().mockResolvedValue("acc-github"),
}));

vi.mock("@trespass/db", () => ({
  createDb: vi.fn(() => dbHolder.db),
}));

describe("functional: GET /api/github/:owner/:repo/issues/check with a configured PAT", () => {
  let app: Awaited<ReturnType<typeof import("@server/index").createApp>>;

  beforeAll(async () => {
    const { createApp } = await import("@server/index");
    app = createApp();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    authSpies.getAccessToken.mockResolvedValue(null);
    dbHolder.db = createDbMock();
  });

  it("returns 404 when the repo is not owned by the user", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    const res = await app.request(
      "/api/github/other/repo/issues/check?title=Test"
    );

    expect(res.status).toBe(404);
    expect(githubSpies.createOctokit).not.toHaveBeenCalled();
    expect(githubSpies.checkForDuplicateIssue).not.toHaveBeenCalled();
  });

  it("returns an empty result when neither PAT nor OAuth token is available", async () => {
    dbHolder.db = createDbMock({ selectResults: [[OWNED_REPO], []] });

    const res = await app.request(
      "/api/github/owner/repo/issues/check?title=Test"
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      duplicate: false,
      isOpen: null,
      issueNumber: null,
      issueUrl: null,
    });
    expect(githubSpies.checkForDuplicateIssue).not.toHaveBeenCalled();
  });

  it("skips duplicate check for a private repo when only OAuth token is available", async () => {
    authSpies.getAccessToken.mockResolvedValue({ accessToken: "gho_oauth" });
    dbHolder.db = createDbMock({ selectResults: [[OWNED_PRIVATE_REPO], []] });

    const res = await app.request(
      "/api/github/owner/private/issues/check?title=Test"
    );

    expect(res.status).toBe(200);
    expect(githubSpies.checkForDuplicateIssue).not.toHaveBeenCalled();
  });

  it("uses OAuth fallback on a public repo when PAT is absent", async () => {
    authSpies.getAccessToken.mockResolvedValue({ accessToken: "gho_oauth" });
    dbHolder.db = createDbMock({ selectResults: [[OWNED_REPO], []] });
    githubSpies.checkForDuplicateIssue.mockResolvedValue({
      duplicate: false,
      isOpen: null,
      issueNumber: null,
      issueUrl: null,
    });

    const res = await app.request(
      "/api/github/owner/repo/issues/check?title=Test"
    );

    expect(res.status).toBe(200);
    expect(githubSpies.createOctokit).toHaveBeenCalledWith("gho_oauth");
  });

  it("decrypts the PAT and returns the duplicate-check result", async () => {
    dbHolder.db = createDbMock({
      selectResults: [[OWNED_REPO], [{ githubPatEnc: "enc(pat)" }]],
    });
    githubSpies.checkForDuplicateIssue.mockResolvedValue({
      duplicate: true,
      isOpen: true,
      issueNumber: 42,
      issueUrl: "https://github.com/owner/repo/issues/42",
    });

    const res = await app.request(
      "/api/github/owner/repo/issues/check?title=%5BSecurity%5D+Test"
    );

    expect(res.status).toBe(200);
    expect(cryptoSpies.decrypt).toHaveBeenCalledWith("enc(pat)");
    expect(githubSpies.createOctokit).toHaveBeenCalledWith("dec(enc(pat))");
    expect(githubSpies.checkForDuplicateIssue).toHaveBeenCalledWith(
      { token: "octokit" },
      "owner",
      "repo",
      "[Security] Test"
    );
    expect(await res.json()).toEqual({
      duplicate: true,
      isOpen: true,
      issueNumber: 42,
      issueUrl: "https://github.com/owner/repo/issues/42",
    });
  });

  it("reports no duplicate when GitHub search finds no match", async () => {
    dbHolder.db = createDbMock({
      selectResults: [[OWNED_REPO], [{ githubPatEnc: "enc(pat)" }]],
    });
    githubSpies.checkForDuplicateIssue.mockResolvedValue({
      duplicate: false,
      isOpen: null,
      issueNumber: null,
      issueUrl: null,
    });

    const res = await app.request(
      "/api/github/owner/repo/issues/check?title=No+Match"
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      duplicate: false,
      isOpen: null,
      issueNumber: null,
      issueUrl: null,
    });
  });

  it.each([
    ["a revoked token", 401, 401],
    ["a forbidden repo or rate limit", 403, 403],
    // Upstream outages keep the app-wide policy: generic 500, no detail out
    ["a server-side failure", 500, 500],
    ["a network failure with no response", null, 500],
  ])("maps %s to HTTP %i", async (_label, githubStatus, expectedStatus) => {
    dbHolder.db = createDbMock({
      selectResults: [[OWNED_REPO], [{ githubPatEnc: "enc(pat)" }]],
    });
    githubSpies.checkForDuplicateIssue.mockRejectedValue(
      new GitHubApiError("upstream failed", githubStatus, new Error("raw"))
    );

    const res = await app.request(
      "/api/github/owner/repo/issues/check?title=Test"
    );

    expect(res.status).toBe(expectedStatus);
    expect(await res.text()).not.toContain("upstream failed");
  });

  it("lets a non-GitHub failure reach the generic error handler", async () => {
    dbHolder.db = createDbMock({
      selectResults: [[OWNED_REPO], [{ githubPatEnc: "enc(pat)" }]],
    });
    githubSpies.checkForDuplicateIssue.mockRejectedValue(new Error("boom"));

    const res = await app.request(
      "/api/github/owner/repo/issues/check?title=Test"
    );

    expect(res.status).toBe(500);
  });
});

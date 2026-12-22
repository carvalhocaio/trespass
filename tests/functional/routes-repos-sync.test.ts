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

const githubSpies = vi.hoisted(() => ({
  createOctokit: vi.fn(() => ({})),
  listUserRepos: vi.fn(),
}));

vi.mock("@trespass/github", () => ({
  createOctokit: githubSpies.createOctokit,
  listUserRepos: githubSpies.listUserRepos,
}));

const dbHolder = vi.hoisted(() => ({
  db: undefined as DbMock | undefined,
}));

vi.mock("@server/lib/github-account", () => ({
  findGitHubAccountId: vi.fn().mockResolvedValue("acc-github"),
}));

vi.mock("@trespass/db", () => ({
  createDb: vi.fn(() => dbHolder.db),
}));

const makeRepoInfo = (githubId: number, name: string) => ({
  githubId,
  name,
  fullName: `owner/${name}`,
  description: `desc ${name}`,
  isPrivate: false,
  defaultBranch: "main",
  language: "TypeScript",
  htmlUrl: `https://github.com/owner/${name}`,
  pushedAt: "2026-12-10T10:00:00Z",
  updatedAt: "2026-12-11T10:00:00Z",
});

describe("functional: POST /api/repos/sync", () => {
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

  it("returns 422 when neither PAT nor OAuth token is available", async () => {
    dbHolder.db = createDbMock({ selectResults: [[{ llmProvider: null }]] });

    const res = await app.request("/api/repos/sync", { method: "POST" });

    expect(res.status).toBe(422);
  });

  it("syncs only public repos using OAuth fallback when PAT is absent", async () => {
    authSpies.getAccessToken.mockResolvedValue({ accessToken: "gho_oauth" });
    dbHolder.db = createDbMock({ selectResults: [[]] });
    githubSpies.listUserRepos.mockResolvedValue([
      makeRepoInfo(1, "public-alpha"),
    ]);

    const res = await app.request("/api/repos/sync", { method: "POST" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ synced: 1, mode: "oauth" });
    expect(githubSpies.createOctokit).toHaveBeenCalledWith("gho_oauth");
    expect(githubSpies.listUserRepos).toHaveBeenCalledWith(expect.anything(), {
      visibility: "public",
    });
  });

  it("returns synced 0 and skips insert when GitHub has no repos", async () => {
    dbHolder.db = createDbMock({
      selectResults: [[{ githubPatEnc: "enc(pat)" }]],
    });
    githubSpies.listUserRepos.mockResolvedValue([]);

    const res = await app.request("/api/repos/sync", { method: "POST" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ synced: 0, mode: "pat" });
    expect(dbHolder.db.insert).not.toHaveBeenCalled();
  });

  it("upserts the fetched repos and returns the synced count", async () => {
    dbHolder.db = createDbMock({
      selectResults: [[{ githubPatEnc: "enc(pat)" }]],
    });
    const repos = [
      makeRepoInfo(1, "alpha"),
      { ...makeRepoInfo(2, "beta"), pushedAt: null, updatedAt: null },
    ];
    githubSpies.listUserRepos.mockResolvedValue(repos);

    const res = await app.request("/api/repos/sync", { method: "POST" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ synced: 2, mode: "pat" });
    expect(githubSpies.listUserRepos).toHaveBeenCalledWith(expect.anything(), {
      visibility: "all",
    });
    expect(dbHolder.db.insert).toHaveBeenCalled();
    expect(dbHolder.db.insertValues).toHaveBeenCalledWith([
      expect.objectContaining({
        userId: "user-1",
        githubId: 1,
        name: "alpha",
        fullName: "owner/alpha",
        description: "desc alpha",
        isPrivate: false,
        defaultBranch: "main",
        language: "TypeScript",
        htmlUrl: "https://github.com/owner/alpha",
        pushedAt: new Date("2026-12-10T10:00:00Z"),
        githubUpdatedAt: new Date("2026-12-11T10:00:00Z"),
        id: expect.any(String),
      }),
      expect.objectContaining({
        userId: "user-1",
        githubId: 2,
        name: "beta",
        fullName: "owner/beta",
        pushedAt: null,
        githubUpdatedAt: null,
        id: expect.any(String),
      }),
    ]);
    expect(dbHolder.db.onConflictDoUpdate).toHaveBeenCalled();
  });
});

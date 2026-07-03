import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDbMock, type DbMock } from "../helpers/db-mock";
import { TEST_ENV } from "../helpers/env-mock";

const MOCK_USER = { id: "user-1", email: "test@example.com", name: "Test" };
const MOCK_SESSION = { id: "session-1", userId: "user-1" };

vi.mock("@trespass/auth", () => ({
  auth: {
    handler: vi.fn(),
    api: {
      getSession: vi.fn().mockResolvedValue({
        user: MOCK_USER,
        session: MOCK_SESSION,
      }),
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
  createOctokit: vi.fn(() => ({ token: "octokit" })),
  checkForDuplicateIssue: vi.fn(),
}));

vi.mock("@trespass/github", () => ({
  createOctokit: githubSpies.createOctokit,
  checkForDuplicateIssue: githubSpies.checkForDuplicateIssue,
}));

const dbHolder = vi.hoisted(() => ({
  db: undefined as DbMock | undefined,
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
    dbHolder.db = createDbMock();
  });

  it("decrypts the PAT and returns the duplicate-check result", async () => {
    dbHolder.db = createDbMock({
      selectResults: [[{ githubPatEnc: "enc(pat)" }]],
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
      selectResults: [[{ githubPatEnc: "enc(pat)" }]],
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
});

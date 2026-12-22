import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDbMock, type DbMock } from "../helpers/db-mock";
import { TEST_ENV } from "../helpers/env-mock";

const MOCK_USER = { id: "user-1", email: "test@example.com", name: "Test" };
const MOCK_SESSION = { id: "session-1", userId: "user-1" };

const JSON_HEADERS = { "content-type": "application/json" };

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

const dbHolder = vi.hoisted(() => ({
  db: undefined as DbMock | undefined,
}));

vi.mock("@server/lib/github-account", () => ({
  findGitHubAccountId: vi.fn().mockResolvedValue("acc-github"),
}));

vi.mock("@trespass/db", () => ({
  createDb: vi.fn(() => dbHolder.db),
}));

const githubSpies = vi.hoisted(() => ({
  getAuthenticated: vi.fn(),
}));

vi.mock("@trespass/github", () => ({
  createOctokit: vi.fn(() => ({
    rest: { users: { getAuthenticated: githubSpies.getAuthenticated } },
  })),
  createGitHubPlaceholder: undefined,
  GitHubApiError: class extends Error {},
  checkForDuplicateIssue: vi.fn(),
  getFileContent: vi.fn(),
  getFileTree: vi.fn(),
  getPackageManifests: vi.fn(),
  listUserRepos: vi.fn(),
  downloadRepoArchive: vi.fn(),
  detectManifestType: vi.fn(),
}));

const llmTestSpy = vi.hoisted(() => ({
  testLlmConfig: vi.fn(),
}));

vi.mock("@server/services/scanner/llm-reviewer", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@server/services/scanner/llm-reviewer")
    >();
  return {
    ...actual,
    testLlmConfig: llmTestSpy.testLlmConfig,
  };
});

describe("functional: /api/me/secrets", () => {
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

  it("PUT inserts when no secret row exists", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    const res = await app.request("/api/me/secrets", {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ githubPat: "ghp_raw" }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(dbHolder.db.insert).toHaveBeenCalled();
    expect(dbHolder.db.update).not.toHaveBeenCalled();
  });

  it("PUT updates when a secret row already exists", async () => {
    dbHolder.db = createDbMock({ selectResults: [[{ id: "sec-1" }]] });

    const res = await app.request("/api/me/secrets", {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ githubPat: "ghp_raw" }),
    });

    expect(res.status).toBe(200);
    expect(dbHolder.db.update).toHaveBeenCalled();
    expect(dbHolder.db.insert).not.toHaveBeenCalled();
  });

  it("PUT rejects an invalid llmProvider enum value", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    const res = await app.request("/api/me/secrets", {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ llmProvider: "invalid" }),
    });

    expect(res.status).toBe(400);
  });

  it("PUT rejects a malformed JSON body", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    const res = await app.request("/api/me/secrets", {
      method: "PUT",
      headers: JSON_HEADERS,
      body: "{ not valid json",
    });

    expect(res.status).toBe(400);
  });

  it("PUT encrypts the raw PAT and LLM key before persisting", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    const rawPat = "ghp_secret_pat";
    const rawLlmKey = "sk-secret-llm-key";

    const res = await app.request("/api/me/secrets", {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({
        githubPat: rawPat,
        llmApiKey: rawLlmKey,
        llmProvider: "openai",
        llmModel: "gpt-4o",
      }),
    });

    expect(res.status).toBe(200);
    expect(cryptoSpies.encrypt).toHaveBeenCalledWith(rawPat);
    expect(cryptoSpies.encrypt).toHaveBeenCalledWith(rawLlmKey);
  });

  it("GET /status reports no credentials when no row exists", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    const res = await app.request("/api/me/secrets/status");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      hasPat: false,
      hasGithubOAuth: false,
      hasLlmKey: false,
      llmProvider: null,
      llmModel: null,
    });
  });

  it("GET /status reports a PAT with no LLM key", async () => {
    authSpies.getAccessToken.mockResolvedValue({ accessToken: "gho_oauth" });
    dbHolder.db = createDbMock({
      selectResults: [[{ githubPatEnc: "enc(pat)", llmApiKeyEnc: null }]],
    });

    const res = await app.request("/api/me/secrets/status");

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      hasPat: true,
      hasGithubOAuth: true,
      hasLlmKey: false,
    });
  });

  it("GET /status echoes provider and model when both are present", async () => {
    dbHolder.db = createDbMock({
      selectResults: [
        [
          {
            githubPatEnc: "enc(pat)",
            llmApiKeyEnc: "enc(key)",
            llmProvider: "anthropic",
            llmModel: "claude-3",
          },
        ],
      ],
    });

    const res = await app.request("/api/me/secrets/status");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      hasPat: true,
      hasGithubOAuth: false,
      hasLlmKey: true,
      llmProvider: "anthropic",
      llmModel: "claude-3",
    });
  });

  it("PUT rejects an empty update body and invalid model names", async () => {
    const emptyRes = await app.request("/api/me/secrets", {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({}),
    });
    expect(emptyRes.status).toBe(400);

    const badModelRes = await app.request("/api/me/secrets", {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ llmModel: "../bad/model" }),
    });
    expect(badModelRes.status).toBe(400);
  });

  it("PUT updates llmProvider and llmModel without re-sending llmApiKey", async () => {
    dbHolder.db = createDbMock({ selectResults: [[{ id: "sec-1" }]] });

    const res = await app.request("/api/me/secrets", {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({
        llmProvider: "google",
        llmModel: "gemini-2.5-flash",
      }),
    });

    expect(res.status).toBe(200);
    expect(dbHolder.db.updateSet).toHaveBeenCalledWith({
      llmProvider: "google",
      llmModel: "gemini-2.5-flash",
    });
  });

  it("DELETE /:kind clears github or llm credentials and rejects invalid kind", async () => {
    const badRes = await app.request("/api/me/secrets/other", {
      method: "DELETE",
    });
    expect(badRes.status).toBe(400);

    const ghRes = await app.request("/api/me/secrets/github", {
      method: "DELETE",
    });
    expect(ghRes.status).toBe(200);
    expect(dbHolder.db?.updateSet).toHaveBeenCalledWith({ githubPatEnc: null });

    const llmRes = await app.request("/api/me/secrets/llm", {
      method: "DELETE",
    });
    expect(llmRes.status).toBe(200);
    expect(dbHolder.db?.updateSet).toHaveBeenCalledWith({
      llmProvider: null,
      llmApiKeyEnc: null,
      llmModel: null,
    });
  });

  it("POST /test validates input and checks github/llm connectivity", async () => {
    const invalidRes = await app.request("/api/me/secrets/test", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ target: "unknown" }),
    });
    expect(invalidRes.status).toBe(400);

    dbHolder.db = createDbMock({ selectResults: [[]] });
    const missingPatRes = await app.request("/api/me/secrets/test", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ target: "github" }),
    });
    expect(missingPatRes.status).toBe(422);

    dbHolder.db = createDbMock({
      selectResults: [[{ githubPatEnc: "enc(pat)" }]],
    });
    githubSpies.getAuthenticated.mockResolvedValueOnce({
      data: { login: "carvalhocaio" },
    });
    const okPatRes = await app.request("/api/me/secrets/test", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ target: "github" }),
    });
    expect(okPatRes.status).toBe(200);
    expect(await okPatRes.json()).toEqual({
      ok: true,
      login: "carvalhocaio",
    });

    dbHolder.db = createDbMock({
      selectResults: [[{ githubPatEnc: "enc(pat)" }]],
    });
    githubSpies.getAuthenticated.mockRejectedValueOnce(new Error("Bad token"));
    const failPatRes = await app.request("/api/me/secrets/test", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ target: "github" }),
    });
    expect(failPatRes.status).toBe(200);
    expect(await failPatRes.json()).toEqual({
      ok: false,
      error: "Bad token",
    });

    dbHolder.db = createDbMock({
      selectResults: [[{ githubPatEnc: "enc(pat)" }]],
    });
    const missingLlmRes = await app.request("/api/me/secrets/test", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ target: "llm" }),
    });
    expect(missingLlmRes.status).toBe(422);

    dbHolder.db = createDbMock({
      selectResults: [
        [
          {
            llmApiKeyEnc: "enc(key)",
            llmProvider: "openai",
            llmModel: "gpt-4.1-mini",
          },
        ],
      ],
    });
    llmTestSpy.testLlmConfig.mockResolvedValueOnce(undefined);
    const okLlmRes = await app.request("/api/me/secrets/test", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ target: "llm" }),
    });
    expect(okLlmRes.status).toBe(200);
    expect(await okLlmRes.json()).toEqual({
      ok: true,
      provider: "openai",
      model: "gpt-4.1-mini",
    });

    dbHolder.db = createDbMock({
      selectResults: [
        [
          {
            llmApiKeyEnc: "enc(key)",
            llmProvider: "openai",
            llmModel: "gpt-4.1-mini",
          },
        ],
      ],
    });
    llmTestSpy.testLlmConfig.mockRejectedValueOnce(
      new Error("openai API error (HTTP 401)")
    );
    const failLlmRes = await app.request("/api/me/secrets/test", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ target: "llm" }),
    });
    expect(failLlmRes.status).toBe(200);
    expect(await failLlmRes.json()).toEqual({
      ok: false,
      error: "openai API error (HTTP 401)",
    });
  });
});

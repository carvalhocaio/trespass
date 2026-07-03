import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDbMock, type DbMock } from "../helpers/db-mock";
import { TEST_ENV } from "../helpers/env-mock";

const MOCK_USER = { id: "user-1", email: "test@example.com", name: "Test" };
const MOCK_SESSION = { id: "session-1", userId: "user-1" };

const JSON_HEADERS = { "content-type": "application/json" };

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

const dbHolder = vi.hoisted(() => ({
  db: undefined as DbMock | undefined,
}));

vi.mock("@trespass/db", () => ({
  createDb: vi.fn(() => dbHolder.db),
}));

describe("functional: /api/me/secrets", () => {
  let app: Awaited<ReturnType<typeof import("@server/index").createApp>>;

  beforeAll(async () => {
    const { createApp } = await import("@server/index");
    app = createApp();
  });

  beforeEach(() => {
    vi.clearAllMocks();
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
      hasLlmKey: false,
      llmProvider: null,
      llmModel: null,
    });
  });

  it("GET /status reports a PAT with no LLM key", async () => {
    dbHolder.db = createDbMock({
      selectResults: [[{ githubPatEnc: "enc(pat)", llmApiKeyEnc: null }]],
    });

    const res = await app.request("/api/me/secrets/status");

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      hasPat: true,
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
      hasLlmKey: true,
      llmProvider: "anthropic",
      llmModel: "claude-3",
    });
  });
});

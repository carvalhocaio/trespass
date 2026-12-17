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

vi.mock("@trespass/crypto", () => ({
  createCrypto: vi.fn(() => ({
    encrypt: vi.fn((value: string) => `enc(${value})`),
    decrypt: vi.fn((value: string) => `dec(${value})`),
  })),
}));

const dbHolder = vi.hoisted(() => ({
  db: undefined as DbMock | undefined,
}));

vi.mock("@trespass/db", () => ({
  createDb: vi.fn(() => dbHolder.db),
}));

describe("functional: GET /api/repos", () => {
  let app: Awaited<ReturnType<typeof import("@server/index").createApp>>;

  beforeAll(async () => {
    const { createApp } = await import("@server/index");
    app = createApp();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    dbHolder.db = createDbMock();
  });

  it("returns an empty list when the user has no synced repos", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    const res = await app.request("/api/repos");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  it("attaches the most recent scan to each repo", async () => {
    const repoA = { id: "repo-a", name: "alpha" };
    const repoB = { id: "repo-b", name: "beta" };
    const newerScanA = {
      id: "scan-new",
      repoId: "repo-a",
      status: "done",
      summary: { total: 2 },
      finishedAt: new Date("2024-02-01"),
    };
    dbHolder.db = createDbMock({
      selectResults: [[repoA, repoB], [newerScanA]],
    });

    const res = await app.request("/api/repos");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      {
        ...repoA,
        lastScan: {
          id: "scan-new",
          status: "done",
          summary: { total: 2 },
          finishedAt: newerScanA.finishedAt.toISOString(),
        },
      },
      { ...repoB, lastScan: null },
    ]);
  });

  it("GET /:id/scans returns 404 when the repo is not owned by the user", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    const res = await app.request("/api/repos/repo-missing/scans");

    expect(res.status).toBe(404);
  });

  it("GET /:id/scans returns scan history for an owned repo", async () => {
    const scanRow = {
      id: "scan-1",
      status: "done",
      includeLlm: true,
      summary: { total: 1 },
      error: null,
      startedAt: new Date("2025-01-01"),
      finishedAt: new Date("2025-01-01"),
      createdAt: new Date("2025-01-01"),
    };
    dbHolder.db = createDbMock({
      selectResults: [[{ id: "repo-a" }], [scanRow]],
    });

    const res = await app.request("/api/repos/repo-a/scans");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      {
        ...scanRow,
        startedAt: scanRow.startedAt.toISOString(),
        finishedAt: scanRow.finishedAt.toISOString(),
        createdAt: scanRow.createdAt.toISOString(),
      },
    ]);
  });

  it("subtracts suppressed triaged findings from repo lastScan summary", async () => {
    const repoA = { id: "repo-a", name: "alpha" };
    const scanA = {
      id: "scan-new",
      repoId: "repo-a",
      status: "done",
      summary: {
        critical: 1,
        high: 1,
        medium: 0,
        low: 0,
        info: 0,
        total: 2,
        filesScanned: 5,
        llmEnriched: false,
      },
      finishedAt: new Date("2025-02-01"),
    };
    dbHolder.db = createDbMock({
      selectResults: [
        [repoA],
        [scanA],
        [{ repoId: "repo-a", fingerprint: "fp-crit" }],
        [
          {
            scanId: "scan-new",
            repoId: "repo-a",
            fingerprint: "fp-crit",
            severity: "critical",
          },
        ],
      ],
    });

    const res = await app.request("/api/repos");

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      lastScan: {
        summary: { critical: number; suppressedCount?: number; total: number };
      };
    }[];
    expect(json[0]?.lastScan.summary).toMatchObject({
      critical: 0,
      high: 1,
      total: 1,
      suppressedCount: 1,
    });
  });

  it("PUT /:id/triage validates input, checks ownership, upserts and deletes on open", async () => {
    const badRes = await app.request("/api/repos/repo-a/triage", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fingerprint: "", status: "invalid" }),
    });
    expect(badRes.status).toBe(400);

    dbHolder.db = createDbMock({ selectResults: [[]] });
    const notFoundRes = await app.request("/api/repos/repo-missing/triage", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fingerprint: "fp-1", status: "false_positive" }),
    });
    expect(notFoundRes.status).toBe(404);

    dbHolder.db = createDbMock({ selectResults: [[{ id: "repo-a" }]] });
    const upsertRes = await app.request("/api/repos/repo-a/triage", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        fingerprint: "fp-1",
        status: "false_positive",
        note: "  test fixture  ",
      }),
    });
    expect(upsertRes.status).toBe(200);
    expect(await upsertRes.json()).toEqual({
      ok: true,
      triage: {
        fingerprint: "fp-1",
        status: "false_positive",
        note: "test fixture",
      },
    });
    expect(dbHolder.db.onConflictDoUpdate).toHaveBeenCalled();

    dbHolder.db = createDbMock({ selectResults: [[{ id: "repo-a" }]] });
    const reopenRes = await app.request("/api/repos/repo-a/triage", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fingerprint: "fp-1", status: "open" }),
    });
    expect(reopenRes.status).toBe(200);
    expect(await reopenRes.json()).toEqual({ ok: true, triage: null });
    expect(dbHolder.db.delete).toHaveBeenCalled();
  });
});

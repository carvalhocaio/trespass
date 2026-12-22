import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDbMock, type DbMock } from "../helpers/db-mock";
import { TEST_ENV } from "../helpers/env-mock";

const MOCK_USER = { id: "user-1", email: "test@example.com", name: "Test" };
const MOCK_SESSION = { id: "session-1", userId: "user-1" };

const JSON_HEADERS = { "content-type": "application/json" };
const THIRTY_ONE_MINUTES_MS = 31 * 60 * 1000;
const TWENTY_NINE_MINUTES_MS = 29 * 60 * 1000;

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

const queueSpies = vi.hoisted(() => ({
  enqueueScan: vi.fn(),
  recoverInterruptedScans: vi.fn().mockResolvedValue({
    failedRunning: 0,
    requeued: 0,
  }),
}));

vi.mock("@server/services/scanner/queue", () => ({
  enqueueScan: queueSpies.enqueueScan,
  recoverInterruptedScans: queueSpies.recoverInterruptedScans,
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

const loggerSpies = vi.hoisted(() => ({ error: vi.fn(), fatal: vi.fn() }));

vi.mock("@server/lib/logger", () => ({
  logger: { error: loggerSpies.error, fatal: loggerSpies.fatal },
}));

describe("functional: /api/scans", () => {
  let app: Awaited<ReturnType<typeof import("@server/index").createApp>>;

  beforeAll(async () => {
    const { createApp } = await import("@server/index");
    app = createApp();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    authSpies.getAccessToken.mockResolvedValue(null);
    queueSpies.enqueueScan.mockReset();
    dbHolder.db = createDbMock();
  });

  it("GET /:id returns 404 when the scan is not found", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    const res = await app.request("/api/scans/scan-1");

    expect(res.status).toBe(404);
  });

  it("GET /:id returns the scan with its findings, triage, and null diff on first scan", async () => {
    const scanRow = { id: "scan-1", status: "done", startedAt: null };
    const findingRow = { id: "f-1", scanId: "scan-1", severity: "high" };
    dbHolder.db = createDbMock({
      selectResults: [[scanRow], [findingRow]],
    });

    const res = await app.request("/api/scans/scan-1");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      scan: scanRow,
      findings: [{ ...findingRow, triage: null, diffStatus: null }],
      diff: null,
    });
  });

  it("GET /:id computes scan diff and merges persistent triage by fingerprint", async () => {
    const scanRow = {
      id: "scan-2",
      repoId: "repo-1",
      status: "done",
      startedAt: null,
      createdAt: new Date("2026-01-02T00:00:00Z"),
    };
    const currFindings = [
      {
        id: "f-existing",
        scanId: "scan-2",
        severity: "high",
        fingerprint: "fp-existing",
        title: "Existing issue",
      },
      {
        id: "f-new",
        scanId: "scan-2",
        severity: "critical",
        fingerprint: "fp-new",
        title: "New issue",
      },
    ];
    const triages = [
      {
        fingerprint: "fp-existing",
        status: "acknowledged",
        note: "Tracking next sprint",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    ];
    const prevFindings = [
      {
        id: "pf-1",
        category: "sast",
        severity: "high",
        title: "Existing issue",
        file: "src/a.ts",
        line: 10,
        fingerprint: "fp-existing",
      },
      {
        id: "pf-fixed",
        category: "secret",
        severity: "critical",
        title: "Removed secret",
        file: "src/old.ts",
        line: 4,
        fingerprint: "fp-fixed",
      },
    ];

    dbHolder.db = createDbMock({
      selectResults: [
        [scanRow],
        currFindings,
        triages,
        [{ id: "scan-1" }],
        prevFindings,
      ],
    });

    const res = await app.request("/api/scans/scan-2");

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      diff: {
        fixedCount: number;
        fixedFindings: { id: string }[];
        newCount: number;
        previousScanId: string;
      };
      findings: {
        diffStatus: string | null;
        id: string;
        triage: { status: string } | null;
      }[];
    };
    expect(body.diff).toEqual({
      previousScanId: "scan-1",
      newCount: 1,
      fixedCount: 1,
      fixedFindings: [prevFindings[1]],
    });
    expect(body.findings[0]).toMatchObject({
      id: "f-existing",
      diffStatus: "existing",
      triage: { status: "acknowledged", note: "Tracking next sprint" },
    });
    expect(body.findings[1]).toMatchObject({
      id: "f-new",
      diffStatus: "new",
      triage: null,
    });
  });

  it("GET /:id recovers a scan stuck running past the threshold", async () => {
    const stuckStart = new Date(Date.now() - THIRTY_ONE_MINUTES_MS);
    const scanRow = {
      id: "scan-1",
      status: "running",
      startedAt: stuckStart,
    };
    dbHolder.db = createDbMock({ selectResults: [[scanRow], []] });

    const res = await app.request("/api/scans/scan-1");

    expect(res.status).toBe(200);
    expect(dbHolder.db.update).toHaveBeenCalled();
    const body = (await res.json()) as { scan: { status: string } };
    expect(body.scan.status).toBe("error");
  });

  it("GET /:id keeps a scan below the configured threshold running", async () => {
    const nearStart = new Date(Date.now() - TWENTY_NINE_MINUTES_MS);
    const scanRow = {
      id: "scan-1",
      status: "running",
      startedAt: nearStart,
    };
    dbHolder.db = createDbMock({ selectResults: [[scanRow], []] });

    const res = await app.request("/api/scans/scan-1");

    expect(res.status).toBe(200);
    expect(dbHolder.db.update).not.toHaveBeenCalled();
    const body = (await res.json()) as { scan: { status: string } };
    expect(body.scan.status).toBe("running");
  });

  it("GET /:id leaves a recently started running scan untouched", async () => {
    const scanRow = {
      id: "scan-1",
      status: "running",
      startedAt: new Date(),
    };
    dbHolder.db = createDbMock({ selectResults: [[scanRow], []] });

    const res = await app.request("/api/scans/scan-1");

    expect(res.status).toBe(200);
    expect(dbHolder.db.update).not.toHaveBeenCalled();
    const body = (await res.json()) as { scan: { status: string } };
    expect(body.scan.status).toBe("running");
  });

  it("DELETE /:id returns 404 when the scan is not found", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    const res = await app.request("/api/scans/scan-1", { method: "DELETE" });

    expect(res.status).toBe(404);
  });

  it("DELETE /:id returns 409 when the scan is already finished", async () => {
    dbHolder.db = createDbMock({
      selectResults: [[{ id: "scan-1", status: "done" }]],
    });

    const res = await app.request("/api/scans/scan-1", { method: "DELETE" });

    expect(res.status).toBe(409);
  });

  it("DELETE /:id returns 409 when the cancel update loses a race", async () => {
    dbHolder.db = createDbMock({
      selectResults: [[{ id: "scan-1", status: "running" }]],
      updateReturning: [],
    });

    const res = await app.request("/api/scans/scan-1", { method: "DELETE" });

    expect(res.status).toBe(409);
  });

  it("DELETE /:id cancels a running scan and returns it", async () => {
    const updated = { id: "scan-1", status: "cancelled" };
    dbHolder.db = createDbMock({
      selectResults: [[{ id: "scan-1", status: "running" }]],
      updateReturning: [updated],
    });

    const res = await app.request("/api/scans/scan-1", { method: "DELETE" });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ scan: updated });
  });

  it("POST / returns 400 when repoId is missing", async () => {
    const res = await app.request("/api/scans", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ includeLlm: true }),
    });

    expect(res.status).toBe(400);
  });

  it("POST / returns 404 when the repo is not found", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    const res = await app.request("/api/scans", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ repoId: "repo-1" }),
    });

    expect(res.status).toBe(404);
  });

  it("POST / returns 422 when neither PAT nor OAuth token is available", async () => {
    const repo = {
      id: "repo-1",
      fullName: "owner/repo",
      defaultBranch: "main",
      isPrivate: false,
    };
    dbHolder.db = createDbMock({
      selectResults: [[repo], [{ llmProvider: null }]],
    });

    const res = await app.request("/api/scans", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ repoId: "repo-1" }),
    });

    expect(res.status).toBe(422);
  });

  it("POST / returns 422 when scanning a private repo without a PAT", async () => {
    authSpies.getAccessToken.mockResolvedValue({ accessToken: "gho_oauth" });
    const repo = {
      id: "repo-1",
      fullName: "owner/private-repo",
      defaultBranch: "main",
      isPrivate: true,
    };
    dbHolder.db = createDbMock({
      selectResults: [[repo], []],
    });

    const res = await app.request("/api/scans", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ repoId: "repo-1" }),
    });

    expect(res.status).toBe(422);
    expect(await res.text()).toContain(
      "Private repositories require a GitHub PAT"
    );
  });

  it("POST / scans a public repo via OAuth fallback when PAT is absent", async () => {
    authSpies.getAccessToken.mockResolvedValue({ accessToken: "gho_oauth" });
    const repo = {
      id: "repo-1",
      fullName: "owner/public-repo",
      defaultBranch: "main",
      isPrivate: false,
    };
    dbHolder.db = createDbMock({
      selectResults: [[repo], []],
      insertReturning: [{ id: "scan-oauth", status: "queued" }],
    });

    const res = await app.request("/api/scans", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ repoId: "repo-1", includeLlm: true }),
    });

    expect(res.status).toBe(201);
    expect(queueSpies.enqueueScan).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        pat: "gho_oauth",
        llmConfig: null,
      })
    );
  });

  it("POST / passes an LLM config when opted in with full secret", async () => {
    const repo = {
      id: "repo-1",
      fullName: "owner/repo",
      defaultBranch: "main",
    };
    const secret = {
      githubPatEnc: "enc(pat)",
      llmApiKeyEnc: "enc(key)",
      llmProvider: "openai",
      llmModel: "gpt-4o",
    };
    const newScan = { id: "scan-new", status: "queued" };
    dbHolder.db = createDbMock({
      selectResults: [[repo], [secret]],
      insertReturning: [newScan],
    });

    const res = await app.request("/api/scans", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ repoId: "repo-1", includeLlm: true }),
    });

    expect(res.status).toBe(201);
    expect(queueSpies.enqueueScan).toHaveBeenCalledWith(expect.any(String), {
      pat: "dec(enc(pat))",
      llmConfig: {
        provider: "openai",
        apiKey: "dec(enc(key))",
        model: "gpt-4o",
      },
    });
  });

  it("POST / passes a null LLM config when the LLM key is absent", async () => {
    const repo = {
      id: "repo-1",
      fullName: "owner/repo",
      defaultBranch: "main",
    };
    const secret = { githubPatEnc: "enc(pat)", llmApiKeyEnc: null };
    dbHolder.db = createDbMock({
      selectResults: [[repo], [secret]],
      insertReturning: [{ id: "scan-new", status: "queued" }],
    });

    const res = await app.request("/api/scans", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ repoId: "repo-1", includeLlm: true }),
    });

    expect(res.status).toBe(201);
    expect(queueSpies.enqueueScan).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ llmConfig: null })
    );
  });

  it("POST / passes a null LLM config when the user opts out", async () => {
    const repo = {
      id: "repo-1",
      fullName: "owner/repo",
      defaultBranch: "main",
    };
    const secret = {
      githubPatEnc: "enc(pat)",
      llmApiKeyEnc: "enc(key)",
      llmProvider: "openai",
      llmModel: "gpt-4o",
    };
    dbHolder.db = createDbMock({
      selectResults: [[repo], [secret]],
      insertReturning: [{ id: "scan-new", status: "queued" }],
    });

    const res = await app.request("/api/scans", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ repoId: "repo-1", includeLlm: false }),
    });

    expect(res.status).toBe(201);
    expect(queueSpies.enqueueScan).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ llmConfig: null })
    );
  });

  it("POST / responds 201 and enqueues the scan asynchronously", async () => {
    const repo = {
      id: "repo-1",
      fullName: "owner/repo",
      defaultBranch: "main",
    };
    const secret = { githubPatEnc: "enc(pat)", llmApiKeyEnc: null };
    const newScan = { id: "scan-new", status: "queued" };
    dbHolder.db = createDbMock({
      selectResults: [[repo], [secret]],
      insertReturning: [newScan],
    });

    const res = await app.request("/api/scans", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ repoId: "repo-1" }),
    });

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ scan: newScan });
    expect(queueSpies.enqueueScan).toHaveBeenCalledTimes(1);
  });

  it("POST / runs the quota checks and the insert in one transaction", async () => {
    const repo = {
      id: "repo-1",
      fullName: "owner/repo",
      defaultBranch: "main",
    };
    const secret = { githubPatEnc: "enc(pat)", llmApiKeyEnc: null };
    dbHolder.db = createDbMock({
      selectResults: [[repo], [secret]],
      insertReturning: [{ id: "scan-new", status: "queued" }],
    });

    const res = await app.request("/api/scans", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ repoId: "repo-1" }),
    });

    expect(res.status).toBe(201);
    expect(dbHolder.db.transaction).toHaveBeenCalledTimes(1);
    // Advisory lock taken before the quota check that precedes the insert
    expect(dbHolder.db.execute).toHaveBeenCalledTimes(1);
  });

  it("POST / propagates a non-quota error raised inside the transaction", async () => {
    const repo = {
      id: "repo-1",
      fullName: "owner/repo",
      defaultBranch: "main",
    };
    const secret = { githubPatEnc: "enc(pat)", llmApiKeyEnc: null };
    dbHolder.db = createDbMock({ selectResults: [[repo], [secret]] });
    // The advisory lock itself is the first thing the transaction does —
    // rejecting it simulates an infra failure unrelated to quotas.
    dbHolder.db.execute.mockRejectedValueOnce(new Error("db unavailable"));

    const res = await app.request("/api/scans", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ repoId: "repo-1" }),
    });

    expect(res.status).toBe(500);
  });

  it("GET /:id/sarif returns 404 when the scan does not exist", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    const res = await app.request("/api/scans/missing/sarif");

    expect(res.status).toBe(404);
  });

  it("GET /:id/sarif exports SARIF 2.1.0 excluding suppressed triaged findings by default", async () => {
    const findings = [
      {
        id: "f-active",
        category: "sast",
        severity: "high",
        ruleId: "eval-usage",
        title: "Dangerous eval",
        description: "eval call",
        file: "src/app.ts",
        line: 3,
        snippet: "eval(x)",
        remediation: "Avoid eval",
        fingerprint: "fp-active",
      },
      {
        id: "f-fp",
        category: "sast",
        severity: "medium",
        ruleId: "cors-wildcard",
        title: "CORS Wildcard",
        description: "cors",
        file: "src/api.ts",
        line: 8,
        snippet: "origin: '*'",
        remediation: "Restrict origin",
        fingerprint: "fp-suppressed",
      },
    ];
    dbHolder.db = createDbMock({
      selectResults: [
        [{ id: "scan-1", repoId: "repo-1", repoFullName: "owner/repo" }],
        findings,
        [{ fingerprint: "fp-suppressed", status: "false_positive" }],
      ],
    });

    const res = await app.request("/api/scans/scan-1/sarif");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/sarif+json");
    expect(res.headers.get("content-disposition")).toContain(
      'filename="trespass-owner-repo-scan-1.sarif"'
    );
    const body = (await res.json()) as {
      version: string;
      runs: { results: { ruleId: string }[] }[];
    };
    expect(body.version).toBe("2.1.0");
    expect(body.runs[0]?.results).toHaveLength(1);
    expect(body.runs[0]?.results[0]?.ruleId).toBe("eval-usage");
  });

  it("GET /:id/sarif includes suppressed findings when includeSuppressed=true", async () => {
    const findings = [
      {
        id: "f-fp",
        category: "sast",
        severity: "medium",
        ruleId: "cors-wildcard",
        title: "CORS Wildcard",
        description: "cors",
        file: "src/api.ts",
        line: 8,
        snippet: "origin: '*'",
        remediation: "Restrict origin",
        fingerprint: "fp-suppressed",
      },
    ];
    dbHolder.db = createDbMock({
      selectResults: [
        [{ id: "scan-1", repoId: "repo-1", repoFullName: "owner/repo" }],
        findings,
      ],
    });

    const res = await app.request(
      "/api/scans/scan-1/sarif?includeSuppressed=true"
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      runs: { results: { ruleId: string }[] }[];
    };
    expect(body.runs[0]?.results).toHaveLength(1);
  });

  it("GET /:id/stream returns 404 when the scan does not exist", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    const res = await app.request("/api/scans/missing/stream");

    expect(res.status).toBe(404);
  });

  it("GET /:id/stream emits snapshot and closes immediately for terminal scans", async () => {
    const finishedAt = new Date("2026-12-21T12:00:00Z");
    dbHolder.db = createDbMock({
      selectResults: [
        [
          {
            id: "scan-done",
            status: "done",
            commitSha: "abc1234",
            progress: [
              { key: "deps", label: "Deps", status: "done", detail: null },
            ],
            summary: { total: 0 },
            error: null,
            startedAt: new Date("2026-12-21T11:59:00Z"),
            finishedAt,
          },
        ],
      ],
    });

    const res = await app.request("/api/scans/scan-done/stream");
    const text = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(text).toContain("event: snapshot");
    expect(text).toContain('"status":"done"');
  });

  it("GET /:id/stream streams live progress updates and closes on terminal event", async () => {
    const { emitScanUpdate } = await import("@server/services/scanner/events");
    dbHolder.db = createDbMock({
      selectResults: [
        [
          {
            id: "scan-live",
            status: "running",
            commitSha: null,
            progress: [],
            summary: null,
            error: null,
            startedAt: null,
            finishedAt: null,
          },
        ],
      ],
    });

    const res = await app.request("/api/scans/scan-live/stream");
    expect(res.status).toBe(200);
    const reader = res.body?.getReader();
    expect(reader).toBeDefined();

    const decoder = new TextDecoder();
    let collected = "";
    const first = await reader?.read();
    collected += decoder.decode(first?.value, { stream: true });
    expect(collected).toContain("event: snapshot");

    emitScanUpdate("scan-live", {
      status: "running",
      progress: [
        {
          key: "scan_code",
          label: "Scanning...",
          status: "running",
          detail: null,
        },
      ],
    });
    emitScanUpdate("scan-live", {
      status: "done",
      summary: {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        info: 0,
        total: 0,
        filesScanned: 1,
        llmEnriched: false,
      },
      finishedAt: "2026-12-21T12:05:00.000Z",
    });

    while (true) {
      const chunk = await reader?.read();
      if (!chunk || chunk.done) {
        break;
      }
      collected += decoder.decode(chunk.value, { stream: true });
    }

    expect(collected).toContain("event: progress");
    expect(collected).toContain('"status":"done"');
  });

  it("GET /:id/stream unsubscribes cleanly when client aborts", async () => {
    dbHolder.db = createDbMock({
      selectResults: [
        [
          {
            id: "scan-abort",
            status: "queued",
            commitSha: null,
            progress: [],
            summary: null,
            error: null,
            startedAt: null,
            finishedAt: null,
          },
        ],
      ],
    });

    const ac = new AbortController();
    const res = await app.request("/api/scans/scan-abort/stream", {
      signal: ac.signal,
    });
    const reader = res.body?.getReader();
    await reader?.read();
    ac.abort();
    await reader?.cancel();
    expect(res.status).toBe(200);
  });

  it("GET /:id/stream emits periodic ping heartbeats and handles duplicate finish safely", async () => {
    vi.useFakeTimers();
    try {
      const { emitScanUpdate } = await import(
        "@server/services/scanner/events"
      );
      dbHolder.db = createDbMock({
        selectResults: [
          [
            {
              id: "scan-ping",
              status: "running",
              commitSha: null,
              progress: [],
              summary: null,
              error: null,
              startedAt: null,
              finishedAt: null,
            },
          ],
        ],
      });

      const ac = new AbortController();
      const res = await app.request("/api/scans/scan-ping/stream", {
        signal: ac.signal,
      });
      const reader = res.body?.getReader();
      const decoder = new TextDecoder();
      let text = decoder.decode((await reader?.read())?.value, {
        stream: true,
      });

      await vi.advanceTimersByTimeAsync(15_000);
      text += decoder.decode((await reader?.read())?.value, { stream: true });
      expect(text).toContain("event: ping");

      emitScanUpdate("scan-ping", { status: "done" });
      await vi.advanceTimersByTimeAsync(0);
      ac.abort();
      await reader?.cancel();
    } finally {
      vi.useRealTimers();
    }
  });
});

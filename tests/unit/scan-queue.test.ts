import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDbMock, type DbMock } from "../helpers/db-mock";
import { TEST_ENV } from "../helpers/env-mock";

vi.mock("@trespass/env/server", () => ({ env: TEST_ENV }));

const dbHolder = vi.hoisted(() => ({
  db: undefined as DbMock | undefined,
}));

vi.mock("@trespass/db", () => ({
  createDb: vi.fn(() => dbHolder.db),
}));

vi.mock("@trespass/crypto", () => ({
  createCrypto: vi.fn(() => ({
    encrypt: vi.fn((v: string) => `enc(${v})`),
    decrypt: vi.fn((v: string) => `dec(${v})`),
  })),
}));

const githubTokenSpies = vi.hoisted(() => ({
  resolveGitHubToken: vi.fn(),
}));

vi.mock("@server/lib/github-token", () => ({
  resolveGitHubToken: githubTokenSpies.resolveGitHubToken,
}));

const loggerSpies = vi.hoisted(() => ({ error: vi.fn(), fatal: vi.fn() }));

vi.mock("@server/lib/logger", () => ({
  logger: { error: loggerSpies.error, fatal: loggerSpies.fatal },
}));

const runScanSpies = vi.hoisted(() => ({
  runScan: vi.fn(),
}));

vi.mock("@server/services/scanner/index", () => ({
  runScan: runScanSpies.runScan,
}));

import { subscribeScanUpdates } from "@server/services/scanner/events";
import {
  enqueueScan,
  recoverInterruptedScans,
} from "@server/services/scanner/queue";

const flushMicrotasks = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

describe("scanner queue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runScanSpies.runScan.mockResolvedValue(undefined);
    githubTokenSpies.resolveGitHubToken.mockResolvedValue(null);
  });

  it("claims a queued scan, uses cached credentials, and dedupes duplicate enqueue", async () => {
    dbHolder.db = createDbMock({
      updateReturning: [
        {
          id: "scan-cached",
          repoId: "repo-1",
          userId: "user-1",
          includeLlm: true,
        },
      ],
      selectResults: [
        [
          {
            id: "repo-1",
            fullName: "acme/widget",
            defaultBranch: "main",
            isPrivate: false,
          },
        ],
      ],
    });

    const llmConfig = {
      provider: "openai" as const,
      apiKey: "sk-test",
      model: "gpt-4o-mini",
    };

    enqueueScan("scan-cached", { pat: "ghp_cached", llmConfig });
    enqueueScan("scan-cached", { pat: "ghp_cached", llmConfig });

    await flushMicrotasks();

    expect(runScanSpies.runScan).toHaveBeenCalledTimes(1);
    expect(runScanSpies.runScan).toHaveBeenCalledWith({
      scanId: "scan-cached",
      repoId: "repo-1",
      userId: "user-1",
      owner: "acme",
      repoName: "widget",
      defaultBranch: "main",
      pat: "ghp_cached",
      llmConfig,
    });
  });

  it("skips cleanly when atomic claim returns no queued row", async () => {
    dbHolder.db = createDbMock({
      updateReturning: [],
    });

    enqueueScan("scan-cancelled", { pat: "ghp_x", llmConfig: null });
    await flushMicrotasks();

    expect(runScanSpies.runScan).not.toHaveBeenCalled();
  });

  it("marks scan failed when repository is missing", async () => {
    dbHolder.db = createDbMock({
      updateReturning: [
        {
          id: "scan-norepo",
          repoId: "missing",
          userId: "user-1",
          includeLlm: false,
        },
      ],
      selectResults: [[]],
    });

    const events: { status: string; error?: string | null }[] = [];
    const unsub = subscribeScanUpdates("scan-norepo", (ev) => events.push(ev));

    enqueueScan("scan-norepo", { pat: "ghp_x", llmConfig: null });
    await flushMicrotasks();
    unsub();

    expect(runScanSpies.runScan).not.toHaveBeenCalled();
    expect(events).toEqual([
      expect.objectContaining({
        status: "error",
        error: "Repository not found",
      }),
    ]);
  });

  it("resolves persisted credentials from DB on recovered scans and fails private repos without PAT", async () => {
    dbHolder.db = createDbMock({
      updateReturning: [
        {
          id: "scan-recovered",
          repoId: "repo-1",
          userId: "user-1",
          includeLlm: true,
        },
      ],
      selectResults: [
        [
          {
            id: "repo-1",
            fullName: "acme/private-app",
            defaultBranch: "main",
            isPrivate: true,
          },
        ],
        [
          {
            githubPatEnc: "enc_pat",
            llmApiKeyEnc: "enc_llm",
            llmProvider: "anthropic",
            llmModel: "claude-3-5-sonnet",
          },
        ],
      ],
    });
    githubTokenSpies.resolveGitHubToken.mockResolvedValue({
      token: "ghp_recovered",
      source: "pat",
    });

    enqueueScan("scan-recovered");
    await flushMicrotasks();

    expect(runScanSpies.runScan).toHaveBeenCalledWith(
      expect.objectContaining({
        scanId: "scan-recovered",
        pat: "ghp_recovered",
        llmConfig: {
          provider: "anthropic",
          apiKey: "dec(enc_llm)",
          model: "claude-3-5-sonnet",
        },
      })
    );

    // Private repo with oauth-only token -> fails gracefully
    dbHolder.db = createDbMock({
      updateReturning: [
        {
          id: "scan-no-pat",
          repoId: "repo-2",
          userId: "user-1",
          includeLlm: false,
        },
      ],
      selectResults: [
        [
          {
            id: "repo-2",
            fullName: "acme/secret",
            defaultBranch: "main",
            isPrivate: true,
          },
        ],
        [undefined],
      ],
    });
    githubTokenSpies.resolveGitHubToken.mockResolvedValue({
      token: "gho_only",
      source: "oauth",
    });

    const events: { status: string; error?: string | null }[] = [];
    const unsub = subscribeScanUpdates("scan-no-pat", (ev) => events.push(ev));
    enqueueScan("scan-no-pat");
    await flushMicrotasks();
    unsub();

    expect(events).toEqual([
      expect.objectContaining({
        status: "error",
        error: "GitHub credentials unavailable — please re-run scan",
      }),
    ]);
  });

  it("logs redacted worker errors when runScan rejects", async () => {
    dbHolder.db = createDbMock({
      updateReturning: [
        {
          id: "scan-boom",
          repoId: "repo-1",
          userId: "user-1",
          includeLlm: false,
        },
      ],
      selectResults: [
        [
          {
            id: "repo-1",
            fullName: "acme/widget",
            defaultBranch: "main",
            isPrivate: false,
          },
        ],
      ],
    });
    runScanSpies.runScan.mockRejectedValueOnce(
      new Error(`crash with ghp_${"a".repeat(36)}`)
    );

    enqueueScan("scan-boom", { pat: "ghp_x", llmConfig: null });
    await flushMicrotasks();

    expect(loggerSpies.error).toHaveBeenCalledWith(
      { scanId: "scan-boom", reason: "crash with [redacted]" },
      "queued scan worker failed"
    );
  });

  it("recoverInterruptedScans fails running scans and re-enqueues queued scans", async () => {
    dbHolder.db = createDbMock({
      updateReturning: [{ id: "running-1" }],
      selectResults: [[{ id: "queued-1" }]],
    });

    const res = await recoverInterruptedScans();
    await flushMicrotasks();

    expect(res).toEqual({ failedRunning: 1, requeued: 1 });
  });

  it("caps concurrency at 2 workers and deduplicates pending scanIds", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    runScanSpies.runScan.mockImplementation(() => gate);

    dbHolder.db = createDbMock({
      selectResults: [
        [
          {
            id: "r1",
            fullName: "acme/a",
            defaultBranch: "main",
            isPrivate: false,
          },
        ],
        [
          {
            id: "r1",
            fullName: "acme/a",
            defaultBranch: "main",
            isPrivate: false,
          },
        ],
        [
          {
            id: "r1",
            fullName: "acme/a",
            defaultBranch: "main",
            isPrivate: false,
          },
        ],
      ],
    });
    dbHolder.db.updateReturningFn
      .mockResolvedValueOnce([
        { id: "s1", repoId: "r1", userId: "u1", includeLlm: false },
      ])
      .mockResolvedValueOnce([
        { id: "s2", repoId: "r1", userId: "u1", includeLlm: false },
      ])
      .mockResolvedValueOnce([
        { id: "s3", repoId: "r1", userId: "u1", includeLlm: false },
      ]);

    enqueueScan("s1", { pat: "ghp_1", llmConfig: null });
    enqueueScan("s2", { pat: "ghp_2", llmConfig: null });
    enqueueScan("s3", { pat: "ghp_3", llmConfig: null });
    enqueueScan("s3", { pat: "ghp_3", llmConfig: null });

    await vi.waitFor(() => {
      expect(runScanSpies.runScan).toHaveBeenCalledTimes(2);
    });

    release();
    await vi.waitFor(() => {
      expect(runScanSpies.runScan).toHaveBeenCalledTimes(3);
    });
  });
});

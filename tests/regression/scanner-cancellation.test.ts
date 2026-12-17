import { runScan } from "@server/services/scanner";
import { auditDependencies } from "@server/services/scanner/deps-auditor";
import { reviewFileWithLlm } from "@server/services/scanner/llm-reviewer";
import { scanFileForPatterns } from "@server/services/scanner/sast-patterns";
import { scanFileForSecrets } from "@server/services/scanner/secrets-detector";
import {
  createOctokit,
  getFileContent,
  getFileTree,
  getPackageManifests,
} from "@trespass/github";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createScannerDbMock,
  type ScannerDbMock,
} from "../helpers/scanner-db-mock";

/**
 * Regression pins for `runScan` cancellation and LLM error handling.
 * A regression in either turns a benign user action into a DB "error".
 */

const { SCAN_TABLE, FINDING_TABLE } = vi.hoisted(() => ({
  SCAN_TABLE: { __table: "scan" },
  FINDING_TABLE: { __table: "finding" },
}));

let mockDb: ScannerDbMock;

vi.mock("@trespass/db", () => ({
  createDb: () => mockDb.db,
}));

vi.mock("@trespass/db/schema/app", () => ({
  finding: FINDING_TABLE,
  scan: SCAN_TABLE,
}));

vi.mock("@trespass/github", () => ({
  createOctokit: vi.fn(() => ({ token: "octokit" })),
  detectManifestType: vi.fn(() => null),
  downloadRepoArchive: vi.fn(() => Promise.resolve(null)),
  getFileTree: vi.fn(),
  getFileContent: vi.fn(),
  getPackageManifests: vi.fn(),
}));

vi.mock("@trespass/github/tar", () => ({
  ArchiveLimitError: class ArchiveLimitError extends Error {},
}));

vi.mock("@server/services/scanner/deps-auditor", () => ({
  auditDependencies: vi.fn(),
}));

vi.mock("@server/services/scanner/llm-reviewer", () => ({
  reviewFileWithLlm: vi.fn(),
}));

vi.mock("@server/services/scanner/sast-patterns", () => ({
  scanFileForPatterns: vi.fn(),
}));

vi.mock("@server/services/scanner/secrets-detector", () => ({
  scanFileForSecrets: vi.fn(),
}));

const OPENAI_CONFIG = {
  apiKey: "test-key",
  model: "gpt-4o-mini",
  provider: "openai" as const,
};

function makeInput(overrides: Partial<Parameters<typeof runScan>[0]> = {}) {
  return {
    defaultBranch: "main",
    llmConfig: null,
    owner: "acme",
    pat: "ghp_test",
    repoId: "repo-1",
    repoName: "widget",
    scanId: "scan-1",
    userId: "user-1",
    ...overrides,
  };
}

function blob(path: string) {
  return { path, sha: `sha-${path}`, type: "blob" as const, size: 10 };
}

beforeEach(() => {
  mockDb = createScannerDbMock();
  vi.mocked(createOctokit).mockReturnValue({ token: "octokit" } as never);
  vi.mocked(getFileTree).mockResolvedValue([]);
  vi.mocked(getFileContent).mockResolvedValue(null);
  vi.mocked(getPackageManifests).mockResolvedValue([]);
  vi.mocked(auditDependencies).mockResolvedValue([]);
  vi.mocked(scanFileForSecrets).mockReturnValue([]);
  vi.mocked(scanFileForPatterns).mockReturnValue([]);
  vi.mocked(reviewFileWithLlm).mockResolvedValue({ findings: [], error: null });
});

describe("regression: user cancellation never writes an error status", () => {
  it("returns silently and leaves status as cancelled", async () => {
    // Flip to cancelled during the dep-audit phase so the post-phase
    // checkCancelled throws ScanCancelledError.
    vi.mocked(auditDependencies).mockImplementation(() => {
      mockDb.setScanStatus("cancelled");
      return Promise.resolve([]);
    });

    await expect(runScan(makeInput())).resolves.toBeUndefined();

    const scanRow = mockDb.getScan();
    expect(scanRow.status).toBe("cancelled");
    expect(scanRow.status).not.toBe("error");
    expect(scanRow.error).toBeNull();
  });
});

describe("regression: unexpected LLM worker error is swallowed", () => {
  it("still finishes as done and keeps the llm_review step", async () => {
    vi.mocked(getFileTree).mockResolvedValue([blob("src/auth.ts")]);
    vi.mocked(getFileContent).mockResolvedValue("const x = 1;");
    vi.mocked(reviewFileWithLlm).mockRejectedValue(
      new Error("network down mid-review")
    );

    await expect(
      runScan(makeInput({ llmConfig: OPENAI_CONFIG }))
    ).resolves.toBeUndefined();

    const scanRow = mockDb.getScan();
    expect(scanRow.status).toBe("done");
    expect(scanRow.error).toBeNull();

    const steps = mockDb.progress.at(-1) as { key: string }[];
    expect(steps.some((s) => s.key === "llm_review")).toBe(true);
  });
});

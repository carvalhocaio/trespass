import { runScan } from "@server/services/scanner";
import { auditDependencies } from "@server/services/scanner/deps-auditor";
import { reviewFileWithLlm } from "@server/services/scanner/llm-reviewer";
import { scanFileForPatterns } from "@server/services/scanner/sast-patterns";
import { scanFileForSecrets } from "@server/services/scanner/secrets-detector";
import {
  createOctokit,
  GitHubApiError,
  getFileContent,
  getFileTree,
  getPackageManifests,
} from "@trespass/github";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createScannerDbMock,
  type ScannerDbMock,
} from "../helpers/scanner-db-mock";

const { SCAN_TABLE, FINDING_TABLE, MockGitHubApiError } = vi.hoisted(() => {
  class MockGitHubApiError extends Error {
    readonly status: number | null;
    constructor(message: string, status: number | null = null) {
      super(message);
      this.name = "GitHubApiError";
      this.status = status;
    }
  }
  return {
    SCAN_TABLE: { __table: "scan" },
    FINDING_TABLE: { __table: "finding" },
    MockGitHubApiError,
  };
});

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
  getFileTree: vi.fn(),
  getFileContent: vi.fn(),
  getPackageManifests: vi.fn(),
  GitHubApiError: MockGitHubApiError,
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

function blob(path: string, size = 100) {
  return { path, sha: `sha-${path}`, type: "blob" as const, size };
}

const noSecrets = () => [];
const noSast = () => [];

function findProgressStep(key: string) {
  const last = mockDb.progress.at(-1) as
    | { detail: null | string; key: string; status: string }[]
    | undefined;
  return last?.find((s) => s.key === key);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockDb = createScannerDbMock();
  vi.mocked(createOctokit).mockReturnValue({ token: "octokit" } as never);
  vi.mocked(getFileTree).mockResolvedValue([]);
  vi.mocked(getFileContent).mockResolvedValue(null);
  vi.mocked(getPackageManifests).mockResolvedValue([]);
  vi.mocked(auditDependencies).mockResolvedValue([]);
  vi.mocked(scanFileForSecrets).mockImplementation(noSecrets);
  vi.mocked(scanFileForPatterns).mockImplementation(noSast);
  vi.mocked(reviewFileWithLlm).mockResolvedValue({ findings: [], error: null });
});

describe("runScan — file selection (shouldScan / extensions)", () => {
  it("scans allowed extensions and skips every SKIP_PATH_PATTERN", async () => {
    const scannable = [
      blob("src/app.ts"),
      blob("lib/util.py"),
      blob("config.yaml"),
    ];
    const skipped = [
      blob("node_modules/pkg/index.js"),
      blob(".git/config.json"),
      blob("dist/bundle.js"),
      blob("build/out.js"),
      blob(".next/page.js"),
      blob(".nuxt/entry.js"),
      blob("coverage/lcov.js"),
      blob(".cache/store.js"),
      blob("vendor/lib.php"),
      blob("__pycache__/mod.py"),
      blob(".venv/site.py"),
      blob("venv/site.py"),
      blob("README.md"),
    ];
    vi.mocked(getFileTree).mockResolvedValue([...scannable, ...skipped]);
    vi.mocked(getFileContent).mockResolvedValue("const x = 1;");

    await runScan(makeInput());

    const scannedPaths = vi.mocked(getFileContent).mock.calls.map((c) => c[3]);
    expect(scannedPaths).toEqual(["src/app.ts", "lib/util.py", "config.yaml"]);
    for (const s of skipped) {
      expect(scannedPaths).not.toContain(s.path);
    }
  });

  it("skips tree entries (type=tree) even with scannable extension", async () => {
    vi.mocked(getFileTree).mockResolvedValue([
      { path: "src", sha: "sha-dir", type: "tree" },
      blob("src/app.ts"),
    ]);
    vi.mocked(getFileContent).mockResolvedValue("const x = 1;");

    await runScan(makeInput());

    const scannedPaths = vi.mocked(getFileContent).mock.calls.map((c) => c[3]);
    expect(scannedPaths).toEqual(["src/app.ts"]);
  });
});

describe("runScan — phaseDepAudit", () => {
  it("reports packages + vulnerable count and inserts npm finding", async () => {
    vi.mocked(getPackageManifests).mockResolvedValue([
      {
        content: JSON.stringify({ dependencies: { a: "1", b: "2" } }),
        path: "package.json",
        type: "npm",
      },
    ]);
    vi.mocked(auditDependencies).mockResolvedValue([
      {
        cveId: "CVE-2021-1",
        description: "Prototype pollution",
        ecosystem: "npm",
        fixedIn: "4.17.21",
        installedVersion: "4.17.20",
        packageName: "lodash",
        remediation: "Upgrade lodash",
        severity: "high",
        title: "lodash vuln",
      },
    ]);

    await runScan(makeInput());

    const step = findProgressStep("audit_deps") as {
      detail: string;
      status: string;
    };
    expect(step.status).toBe("warn");
    expect(step.detail).toBe("2 packages · 1 vulnerable");

    const dep = mockDb.getFindings().find((f) => f.category === "dependency");
    expect(dep?.file).toBe("package.json");
    expect(dep?.description).toBe(
      [
        "Prototype pollution",
        "CVE: CVE-2021-1",
        "Package: lodash@4.17.20",
        "Fixed in: 4.17.21",
      ].join("\n")
    );
  });

  it("reports vulnerabilities-only when no packages counted (python)", async () => {
    vi.mocked(getPackageManifests).mockResolvedValue([]);
    vi.mocked(auditDependencies).mockResolvedValue([
      {
        cveId: null,
        description: "Insecure default",
        ecosystem: "python",
        fixedIn: null,
        installedVersion: "1.0.0",
        packageName: "django",
        remediation: "Upgrade django",
        severity: "medium",
        title: "django vuln",
      },
    ]);

    await runScan(makeInput());

    const step = findProgressStep("audit_deps") as {
      detail: string;
      status: string;
    };
    expect(step.status).toBe("warn");
    expect(step.detail).toBe("1 vulnerabilities");

    const dep = mockDb.getFindings().find((f) => f.category === "dependency");
    expect(dep?.file).toBe("requirements.txt");
    expect(dep?.description).toBe(
      ["Insecure default", "Package: django@1.0.0"].join("\n")
    );
  });

  it("marks audit done when there are no vulnerabilities", async () => {
    vi.mocked(getPackageManifests).mockResolvedValue([]);
    vi.mocked(auditDependencies).mockResolvedValue([]);

    await runScan(makeInput());

    const step = findProgressStep("audit_deps") as {
      detail: string;
      status: string;
    };
    expect(step.status).toBe("done");
    expect(step.detail).toBe("0 vulnerabilities");
  });
});

describe("runScan — countManifestPackages", () => {
  it("sums dependencies + devDependencies + install_requires", async () => {
    vi.mocked(getPackageManifests).mockResolvedValue([
      {
        content: JSON.stringify({
          dependencies: { a: "1" },
          devDependencies: { b: "2" },
          install_requires: { c: "3" },
        }),
        path: "package.json",
        type: "npm",
      },
    ]);
    vi.mocked(auditDependencies).mockResolvedValue([
      {
        cveId: null,
        description: "x",
        ecosystem: "npm",
        fixedIn: null,
        installedVersion: "1",
        packageName: "a",
        remediation: "y",
        severity: "low",
        title: "t",
      },
    ]);

    await runScan(makeInput());

    const step = findProgressStep("audit_deps") as { detail: string };
    expect(step.detail).toBe("3 packages · 1 vulnerable");
  });

  it("ignores invalid JSON manifests (catch branch keeps accumulator)", async () => {
    vi.mocked(getPackageManifests).mockResolvedValue([
      { content: "not-json{", path: "package.json", type: "npm" },
    ]);
    vi.mocked(auditDependencies).mockResolvedValue([
      {
        cveId: null,
        description: "x",
        ecosystem: "npm",
        fixedIn: null,
        installedVersion: "1",
        packageName: "a",
        remediation: "y",
        severity: "low",
        title: "t",
      },
    ]);

    await runScan(makeInput());

    const step = findProgressStep("audit_deps") as { detail: string };
    expect(step.detail).toBe("1 vulnerabilities");
  });

  it("ignores schema-invalid manifests (safeParse failure keeps accumulator)", async () => {
    vi.mocked(getPackageManifests).mockResolvedValue([
      {
        content: JSON.stringify({ dependencies: [1, 2, 3] }),
        path: "package.json",
        type: "npm",
      },
    ]);
    vi.mocked(auditDependencies).mockResolvedValue([
      {
        cveId: null,
        description: "x",
        ecosystem: "npm",
        fixedIn: null,
        installedVersion: "1",
        packageName: "a",
        remediation: "y",
        severity: "low",
        title: "t",
      },
    ]);

    await runScan(makeInput());

    const step = findProgressStep("audit_deps") as { detail: string };
    expect(step.detail).toBe("1 vulnerabilities");
  });
});

describe("runScan — phaseCodeScan", () => {
  it("skips files whose content is null", async () => {
    vi.mocked(getFileTree).mockResolvedValue([blob("src/app.ts")]);
    vi.mocked(getFileContent).mockResolvedValue(null);

    await runScan(makeInput());

    const step = findProgressStep("scan_code");
    expect(step?.detail).toBe("0 files · 0 flagged");
    expect(scanFileForSecrets).not.toHaveBeenCalled();
  });

  it("queues files with direct findings for LLM review", async () => {
    vi.mocked(getFileTree).mockResolvedValue([blob("src/plain.ts")]);
    vi.mocked(getFileContent).mockResolvedValue("secret code");
    vi.mocked(scanFileForSecrets).mockReturnValue([
      {
        description: "leaked key",
        inComment: false,
        line: 3,
        remediation: "rotate",
        severity: "critical",
        snippet: "sk_live_x",
        title: "API key",
      },
    ]);

    await runScan(makeInput({ llmConfig: OPENAI_CONFIG }));

    expect(reviewFileWithLlm).toHaveBeenCalledWith(
      "src/plain.ts",
      "secret code",
      OPENAI_CONFIG
    );
    const step = findProgressStep("scan_code");
    expect(step?.status).toBe("warn");
    expect(step?.detail).toBe("1 files · 1 flagged");
  });

  it("queues priority files even without direct findings", async () => {
    vi.mocked(getFileTree).mockResolvedValue([blob("src/auth.ts")]);
    vi.mocked(getFileContent).mockResolvedValue("export const login = 1;");

    await runScan(makeInput({ llmConfig: OPENAI_CONFIG }));

    expect(reviewFileWithLlm).toHaveBeenCalledWith(
      "src/auth.ts",
      "export const login = 1;",
      OPENAI_CONFIG
    );
    const step = findProgressStep("scan_code");
    expect(step?.status).toBe("done");
    expect(step?.detail).toBe("1 files · 0 flagged");
  });

  it("does not queue non-priority files without findings", async () => {
    vi.mocked(getFileTree).mockResolvedValue([blob("src/plain.ts")]);
    vi.mocked(getFileContent).mockResolvedValue("const x = 1;");

    await runScan(makeInput({ llmConfig: OPENAI_CONFIG }));

    expect(reviewFileWithLlm).not.toHaveBeenCalled();
  });

  it("skips a file whose read throws GitHubApiError and keeps scanning", async () => {
    vi.mocked(getFileTree).mockResolvedValue([
      blob("src/blocked.ts"),
      blob("src/ok.ts"),
    ]);
    vi.mocked(getFileContent).mockImplementation(
      (_octokit, _owner, _repoName, path) =>
        path === "src/blocked.ts"
          ? Promise.reject(new GitHubApiError("rate limited", 403))
          : Promise.resolve("const x = 1;")
    );

    await runScan(makeInput());

    // The unreadable file is skipped, not counted — only the other one is.
    const step = findProgressStep("scan_code");
    expect(step?.detail).toBe("1 files · 0 flagged");
    expect(mockDb.getScan().status).toBe("done");
  });

  it("rethrows a non-GitHubApiError from getFileContent and errors the scan", async () => {
    vi.mocked(getFileTree).mockResolvedValue([blob("src/app.ts")]);
    vi.mocked(getFileContent).mockRejectedValue(new Error("network down"));

    await runScan(makeInput());

    expect(mockDb.getScan().status).toBe("error");
    expect(mockDb.getScan().error).toContain("network down");
  });

  it("marks scan_code interrupted and rethrows on cancellation mid-loop", async () => {
    vi.mocked(getFileTree).mockResolvedValue([
      blob("src/a.ts"),
      blob("src/b.ts"),
    ]);
    vi.mocked(getFileContent).mockImplementation(() => {
      mockDb.setScanStatus("cancelled");
      return Promise.resolve("const x = 1;");
    });

    await runScan(makeInput());

    const step = findProgressStep("scan_code");
    expect(step?.status).toBe("error");
    expect(step?.detail).toBe("interrupted");
    expect(mockDb.getScan().status).toBe("cancelled");
  });
});

describe("runScan — sast findings", () => {
  it("inserts a sast finding and flags the file", async () => {
    vi.mocked(getFileTree).mockResolvedValue([blob("src/app.ts")]);
    vi.mocked(getFileContent).mockResolvedValue("eval(x)");
    vi.mocked(scanFileForPatterns).mockReturnValue([
      {
        description: "dynamic eval",
        line: 1,
        remediation: "avoid eval",
        severity: "high",
        snippet: "eval(x)",
        title: "eval usage",
      },
    ]);

    await runScan(makeInput());

    const sast = mockDb.getFindings().find((f) => f.category === "sast");
    expect(sast?.severity).toBe("high");
    expect(sast?.title).toBe("eval usage");
  });
});

describe("runScan — runLlmPhase", () => {
  function priorityTree(count: number) {
    return Array.from({ length: count }, (_, i) => blob(`src/auth${i}.ts`));
  }

  it("reviews every queued file below the concurrency-derived cap", async () => {
    vi.mocked(getFileTree).mockResolvedValue(priorityTree(12));
    vi.mocked(getFileContent).mockResolvedValue("const x = 1;");

    await runScan(makeInput({ llmConfig: OPENAI_CONFIG }));

    expect(reviewFileWithLlm).toHaveBeenCalledTimes(12);
    const step = findProgressStep("llm_review");
    expect(step?.detail).toBe("12 files reviewed");
  });

  it("reviews at most 30 files regardless of queue size", async () => {
    vi.mocked(getFileTree).mockResolvedValue(priorityTree(35));
    vi.mocked(getFileContent).mockResolvedValue("const x = 1;");

    await runScan(makeInput({ llmConfig: OPENAI_CONFIG }));

    expect(reviewFileWithLlm).toHaveBeenCalledTimes(30);
    const step = findProgressStep("llm_review");
    expect(step?.detail).toBe("30 files reviewed");
  });

  it("stops early once the phase deadline is exceeded", async () => {
    const nowSpy = vi.spyOn(Date, "now");
    nowSpy.mockReturnValueOnce(0).mockReturnValue(Number.MAX_SAFE_INTEGER);
    vi.mocked(getFileTree).mockResolvedValue(priorityTree(8));
    vi.mocked(getFileContent).mockResolvedValue("const x = 1;");

    await runScan(makeInput({ llmConfig: OPENAI_CONFIG }));

    expect(reviewFileWithLlm).not.toHaveBeenCalled();
    nowSpy.mockRestore();
  });

  it("surfaces the last LLM error in the review step detail", async () => {
    vi.mocked(getFileTree).mockResolvedValue([blob("src/auth0.ts")]);
    vi.mocked(getFileContent).mockResolvedValue("const x = 1;");
    vi.mocked(reviewFileWithLlm).mockResolvedValue({
      findings: [],
      error: "provider exploded",
    });

    await runScan(makeInput({ llmConfig: OPENAI_CONFIG }));

    const step = findProgressStep("llm_review");
    expect(step?.status).toBe("warn");
    expect(step?.detail).toBe("LLM review error: provider exploded");
  });

  it("inserts LLM findings marked as enriched", async () => {
    vi.mocked(getFileTree).mockResolvedValue([blob("src/auth0.ts")]);
    vi.mocked(getFileContent).mockResolvedValue("const x = 1;");
    vi.mocked(reviewFileWithLlm).mockResolvedValue({
      findings: [
        {
          description: "insecure jwt",
          file: "src/auth0.ts",
          line: 4,
          remediation: "sign properly",
          severity: "medium",
          snippet: "jwt.sign",
          title: "weak jwt",
        },
      ],
      error: null,
    });

    await runScan(makeInput({ llmConfig: OPENAI_CONFIG }));

    const llm = mockDb.getFindings().find((f) => f.category === "llm");
    expect(llm?.llmEnriched).toBe(true);
    expect(llm?.severity).toBe("medium");
  });

  it("aborts the LLM phase on cancellation without an error status", async () => {
    vi.mocked(getFileTree).mockResolvedValue(priorityTree(6));
    vi.mocked(getFileContent).mockResolvedValue("const x = 1;");
    const llmFinding = {
      description: "d",
      file: "src/auth0.ts",
      line: 1,
      remediation: "r",
      severity: "low" as const,
      snippet: "s",
      title: "t",
    };
    let reviews = 0;
    // The first review flips the scan to cancelled and returns no findings, so
    // that worker races ahead to the throwing checkCancelled while the other
    // workers are still inside their (long) findings-insertion loops — which
    // exercises the `if (aborted) return` guard inside that loop.
    const manyFindings = Array.from({ length: 40 }, () => llmFinding);
    vi.mocked(reviewFileWithLlm).mockImplementation(() => {
      reviews++;
      if (reviews === 1) {
        mockDb.setScanStatus("cancelled");
        return Promise.resolve({ findings: [], error: null });
      }
      return Promise.resolve({ findings: manyFindings, error: null });
    });

    await expect(
      runScan(makeInput({ llmConfig: OPENAI_CONFIG }))
    ).resolves.toBeUndefined();

    expect(mockDb.getScan().status).toBe("cancelled");
    expect(mockDb.getScan().status).not.toBe("error");
  });
});

describe("runScan — top-level orchestration", () => {
  it("produces a summary that matches the inserted findings exactly", async () => {
    vi.mocked(getPackageManifests).mockResolvedValue([]);
    vi.mocked(auditDependencies).mockResolvedValue([
      {
        cveId: null,
        description: "dep",
        ecosystem: "npm",
        fixedIn: null,
        installedVersion: "1",
        packageName: "a",
        remediation: "fix",
        severity: "medium",
        title: "dep vuln",
      },
    ]);
    vi.mocked(getFileTree).mockResolvedValue([blob("src/auth.ts")]);
    vi.mocked(getFileContent).mockResolvedValue("code");
    vi.mocked(scanFileForSecrets).mockReturnValue([
      {
        description: "key",
        inComment: false,
        line: 1,
        remediation: "rotate",
        severity: "critical",
        snippet: "sk",
        title: "secret",
      },
    ]);
    vi.mocked(scanFileForPatterns).mockReturnValue([
      {
        description: "eval",
        line: 2,
        remediation: "avoid",
        severity: "high",
        snippet: "eval",
        title: "sast",
      },
    ]);
    vi.mocked(reviewFileWithLlm).mockResolvedValue({
      findings: [
        {
          description: "llm",
          file: "src/auth.ts",
          line: 3,
          remediation: "fix",
          severity: "low",
          snippet: "x",
          title: "llm",
        },
      ],
      error: null,
    });

    await runScan(makeInput({ llmConfig: OPENAI_CONFIG }));

    const scanRow = mockDb.getScan();
    expect(scanRow.status).toBe("done");
    expect(scanRow.summary).toEqual({
      critical: 1,
      high: 1,
      medium: 1,
      low: 1,
      info: 0,
      total: 4,
      filesScanned: 1,
      llmEnriched: true,
    });
  });

  it("skips the LLM phase when llmConfig is null", async () => {
    vi.mocked(getFileTree).mockResolvedValue([blob("src/auth.ts")]);
    vi.mocked(getFileContent).mockResolvedValue("code");

    await runScan(makeInput({ llmConfig: null }));

    expect(reviewFileWithLlm).not.toHaveBeenCalled();
    expect(findProgressStep("llm_review")).toBeUndefined();
    expect(
      (mockDb.getScan().summary as { llmEnriched: boolean }).llmEnriched
    ).toBe(false);
  });

  it("skips the LLM phase when the queue is empty", async () => {
    vi.mocked(getFileTree).mockResolvedValue([blob("src/plain.ts")]);
    vi.mocked(getFileContent).mockResolvedValue("const x = 1;");

    await runScan(makeInput({ llmConfig: OPENAI_CONFIG }));

    expect(reviewFileWithLlm).not.toHaveBeenCalled();
    expect(findProgressStep("llm_review")).toBeUndefined();
    expect(
      (mockDb.getScan().summary as { llmEnriched: boolean }).llmEnriched
    ).toBe(false);
  });

  it("writes error status with the message on unexpected failure", async () => {
    vi.mocked(getFileTree).mockRejectedValue(new Error("tree blew up"));

    await runScan(makeInput());

    const scanRow = mockDb.getScan();
    expect(scanRow.status).toBe("error");
    expect(scanRow.error).toBe("tree blew up");
  });

  it("stringifies non-Error throws in the error status", async () => {
    vi.mocked(getFileTree).mockRejectedValue("boom string");

    await runScan(makeInput());

    const scanRow = mockDb.getScan();
    expect(scanRow.status).toBe("error");
    expect(scanRow.error).toBe("boom string");
  });
});

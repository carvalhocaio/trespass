import { runScan } from "@server/services/scanner";
import { reviewFileWithLlm } from "@server/services/scanner/llm-reviewer";
import {
  createOctokit,
  detectManifestType,
  downloadRepoArchive,
  GitHubApiError,
  getFileContent,
  getFileTree,
  getPackageManifests,
} from "@trespass/github";
import { ArchiveLimitError } from "@trespass/github/tar";
import { scanFileForAiSecurity } from "@trespass/scanner/ai-security";
import { auditDependencies } from "@trespass/scanner/deps";
import { scanFileForPatterns } from "@trespass/scanner/sast";
import { scanFileForSecrets } from "@trespass/scanner/secrets";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createScannerDbMock,
  type ScannerDbMock,
} from "../helpers/scanner-db-mock";

const { SCAN_TABLE, FINDING_TABLE, MockGitHubApiError, MockArchiveLimitError } =
  vi.hoisted(() => {
    class MockGitHubApiError extends Error {
      readonly status: number | null;
      constructor(message: string, status: number | null = null) {
        super(message);
        this.name = "GitHubApiError";
        this.status = status;
      }
    }
    class MockArchiveLimitError extends Error {
      constructor(message = "archive too large") {
        super(message);
        this.name = "ArchiveLimitError";
      }
    }
    return {
      SCAN_TABLE: { __table: "scan" },
      FINDING_TABLE: { __table: "finding" },
      MockGitHubApiError,
      MockArchiveLimitError,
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
  detectManifestType: vi.fn((path: string) =>
    path.endsWith("package.json") ? "npm" : null
  ),
  downloadRepoArchive: vi.fn(),
  getFileTree: vi.fn(),
  getFileContent: vi.fn(),
  getPackageManifests: vi.fn(),
  GitHubApiError: MockGitHubApiError,
}));

vi.mock("@trespass/github/tar", () => ({
  ArchiveLimitError: MockArchiveLimitError,
}));

vi.mock("@trespass/scanner/ai-security", () => ({
  scanFileForAiSecurity: vi.fn(),
}));

vi.mock("@trespass/scanner/deps", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@trespass/scanner/deps")>();
  return {
    ...actual,
    auditDependencies: vi.fn(),
  };
});

vi.mock("@server/services/scanner/llm-reviewer", () => ({
  reviewFileWithLlm: vi.fn(),
}));

vi.mock("@trespass/scanner/sast", () => ({
  scanFileForPatterns: vi.fn(),
}));

vi.mock("@trespass/scanner/secrets", () => ({
  scanFileForSecrets: vi.fn(),
}));

const FINGERPRINT_HEX_24 = /^[0-9a-f]{24}$/;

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
const noAi = () => [];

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
  vi.mocked(downloadRepoArchive).mockResolvedValue(null as never);
  vi.mocked(detectManifestType).mockImplementation((path: string) =>
    path.endsWith("package.json") ? "npm" : null
  );
  vi.mocked(getFileTree).mockResolvedValue([]);
  vi.mocked(getFileContent).mockResolvedValue(null);
  vi.mocked(getPackageManifests).mockResolvedValue([]);
  vi.mocked(auditDependencies).mockResolvedValue([]);
  vi.mocked(scanFileForSecrets).mockImplementation(noSecrets);
  vi.mocked(scanFileForPatterns).mockImplementation(noSast);
  vi.mocked(scanFileForAiSecurity).mockImplementation(noAi);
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
        manifestPath: "package.json",
        packageName: "lodash",
        remediation: "Upgrade lodash",
        ruleId: "CVE-2021-1",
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
        "Package: lodash@4.17.20",
        "CVE: CVE-2021-1",
        "Fixed in: 4.17.21",
        "",
        "Prototype pollution",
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
        manifestPath: "requirements.txt",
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
      ["Package: django@1.0.0", "", "Insecure default"].join("\n")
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
  it("counts packages across npm and python manifests", async () => {
    vi.mocked(getPackageManifests).mockResolvedValue([
      {
        content: JSON.stringify({
          dependencies: { a: "1" },
          devDependencies: { b: "2" },
        }),
        path: "package.json",
        type: "npm",
      },
      {
        content: "django==4.2.0\n",
        path: "requirements.txt",
        type: "python",
      },
    ]);
    vi.mocked(auditDependencies).mockResolvedValue([
      {
        cveId: null,
        description: "x",
        ecosystem: "npm",
        fixedIn: null,
        installedVersion: "1",
        manifestPath: "package.json",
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

  it("ignores invalid JSON manifests", async () => {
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
        manifestPath: "package.json",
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
      OPENAI_CONFIG,
      [
        {
          category: "secret",
          line: 3,
          ruleId: null,
          severity: "critical",
          title: "API key",
        },
      ]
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
      OPENAI_CONFIG,
      []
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
    vi.mocked(reviewFileWithLlm).mockImplementation(async () => {
      reviews++;
      if (reviews === 1) {
        mockDb.setScanStatus("cancelled");
        return { findings: [], error: null };
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { findings: manyFindings, error: null };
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
        manifestPath: "package.json",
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

describe("runScan — tarball archive primary path", () => {
  it("scans manifests and code from archive in one GitHub call and batches findings", async () => {
    vi.mocked(downloadRepoArchive).mockImplementation(
      (_octokit, _owner, _repo, _ref, options) => {
        const should = options?.shouldExtract;
        expect(should?.("node_modules/x/index.js")).toBe(false);
        expect(should?.("src/auth.ts")).toBe(true);
        expect(should?.("package.json")).toBe(true);
        expect(should?.("README.md")).toBe(false);

        return Promise.resolve({
          commitSha: "abc1234",
          totalFiles: 5,
          skippedBinary: 0,
          skippedLarge: 0,
          files: [
            {
              path: "package.json",
              content: JSON.stringify({ dependencies: { lodash: "4.17.20" } }),
              size: 40,
            },
            { path: "src/auth.ts", content: "const k = 'x';", size: 14 },
            { path: "src/plain.ts", content: "const y = 2;", size: 12 },
            { path: "src/empty.ts", content: "", size: 0 },
          ],
        });
      }
    );
    vi.mocked(auditDependencies).mockResolvedValue([
      {
        cveId: "CVE-2021-1",
        description: "vuln",
        ecosystem: "npm",
        fixedIn: "4.17.21",
        installedVersion: "4.17.20",
        manifestPath: "package.json",
        packageName: "lodash",
        remediation: "upgrade",
        severity: "high",
        title: "lodash vuln",
      },
    ]);
    vi.mocked(scanFileForSecrets).mockImplementation((_content, path) =>
      path === "src/plain.ts"
        ? [
            {
              description: "leaked",
              inComment: false,
              line: 1,
              remediation: "rotate",
              severity: "critical",
              snippet: "sk",
              title: "secret",
            },
          ]
        : []
    );

    await runScan(makeInput({ llmConfig: OPENAI_CONFIG }));

    expect(getFileTree).not.toHaveBeenCalled();
    expect(getPackageManifests).not.toHaveBeenCalled();
    expect(getFileContent).not.toHaveBeenCalled();
    expect(reviewFileWithLlm).toHaveBeenCalledTimes(2);
    expect(mockDb.getScan().status).toBe("done");
    expect(mockDb.getScan().summary).toEqual({
      critical: 1,
      high: 1,
      medium: 0,
      low: 0,
      info: 0,
      total: 2,
      filesScanned: 3,
      llmEnriched: true,
    });
  });

  it("handles clean archive code scans and batch-inserts >50 findings cleanly", async () => {
    vi.mocked(downloadRepoArchive).mockResolvedValue({
      commitSha: "abc1234",
      totalFiles: 2,
      skippedBinary: 0,
      skippedLarge: 0,
      files: [{ path: "src/app.ts", content: "const ok = 1;", size: 13 }],
    });
    vi.mocked(scanFileForPatterns).mockReturnValue(
      Array.from({ length: 60 }, (_, idx) => ({
        description: `desc-${idx}`,
        line: idx + 1,
        remediation: "fix",
        severity: "low" as const,
        snippet: "code",
        title: `issue-${idx}`,
      }))
    );

    await runScan(makeInput());

    expect(mockDb.getFindings()).toHaveLength(60);
    expect(findProgressStep("scan_code")?.status).toBe("warn");
  });

  it("cancels cleanly during archive scan after batch interval", async () => {
    const files = Array.from({ length: 27 }, (_, i) => ({
      path: `src/file${i}.ts`,
      content: "const x = 1;",
      size: 12,
    }));
    vi.mocked(downloadRepoArchive).mockResolvedValue({
      commitSha: "abc1234",
      totalFiles: 27,
      skippedBinary: 0,
      skippedLarge: 0,
      files,
    });
    let seen = 0;
    vi.mocked(scanFileForSecrets).mockImplementation(() => {
      seen++;
      if (seen === 26) {
        mockDb.setScanStatus("cancelled");
      }
      return [];
    });

    await runScan(makeInput());

    expect(mockDb.getScan().status).toBe("cancelled");
    expect(findProgressStep("scan_code")?.detail).toBe("interrupted");
  });

  it("falls back to tree scan when ArchiveLimitError is thrown", async () => {
    vi.mocked(downloadRepoArchive).mockRejectedValue(
      new ArchiveLimitError("too big")
    );
    vi.mocked(getFileTree).mockResolvedValue([blob("src/app.ts")]);
    vi.mocked(getFileContent).mockResolvedValue("const x = 1;");

    await runScan(makeInput());

    expect(getFileTree).toHaveBeenCalledTimes(1);
    expect(getFileContent).toHaveBeenCalledTimes(1);
    expect(mockDb.getScan().status).toBe("done");
  });

  it("fails the scan without falling back when downloadRepoArchive throws GitHubApiError", async () => {
    vi.mocked(downloadRepoArchive).mockRejectedValue(
      new GitHubApiError("Bad credentials", 401)
    );

    await runScan(makeInput());

    expect(getFileTree).not.toHaveBeenCalled();
    expect(mockDb.getScan().status).toBe("error");
    expect(mockDb.getScan().error).toContain("Bad credentials");
  });

  it("applies .trespass.yml filters, inline ignores, and computes fingerprints", async () => {
    vi.mocked(downloadRepoArchive).mockResolvedValue({
      commitSha: "deadbeef1234",
      totalFiles: 3,
      skippedBinary: 0,
      skippedLarge: 0,
      files: [
        {
          path: ".trespass.yml",
          content: [
            "min_severity: high",
            "ignore_paths:",
            "  - fixtures/**",
            "ignore_rules:",
            "  - weak-hash-md5",
          ].join("\n"),
          size: 80,
        },
        { path: "fixtures/demo.ts", content: "eval(x);", size: 7 },
        {
          path: "src/app.ts",
          content: [
            "const a = eval(suppressed); // trespass-ignore: eval-usage",
            "const b = eval(kept);",
          ].join("\n"),
          size: 80,
        },
      ],
    });
    vi.mocked(scanFileForPatterns).mockReturnValue([
      {
        ruleId: "weak-hash-md5",
        title: "Weak MD5",
        description: "md5",
        severity: "high",
        line: 1,
        snippet: "md5(x)",
        remediation: "use sha256",
      },
      {
        ruleId: "eval-usage",
        title: "Eval suppressed inline",
        description: "eval",
        severity: "critical",
        line: 1,
        snippet: "eval(suppressed)",
        remediation: "avoid eval",
      },
      {
        ruleId: "eval-usage",
        title: "Eval kept",
        description: "eval",
        severity: "critical",
        line: 2,
        snippet: "eval(kept)",
        remediation: "avoid eval",
      },
    ]);
    vi.mocked(scanFileForSecrets).mockReturnValue([
      {
        ruleId: "stripe-publishable-key",
        title: "Stripe pk below min_severity",
        description: "pk",
        inComment: false,
        severity: "medium",
        line: 1,
        snippet: "pk_live_123",
        remediation: "env",
      },
    ]);

    await runScan(makeInput());

    const findings = mockDb.getFindings();
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      ruleId: "eval-usage",
      title: "Eval kept",
      fingerprint: expect.stringMatching(FINGERPRINT_HEX_24),
    });
    expect(mockDb.getScan()).toMatchObject({
      branch: "main",
      commitSha: "deadbeef1234",
      status: "done",
    });
    expect(findProgressStep("repo_config")?.detail).toContain(
      "1 ignored paths"
    );
  });

  it("loads .trespass.yml during tree-scan fallback when present", async () => {
    vi.mocked(downloadRepoArchive).mockResolvedValue(null);
    vi.mocked(getFileTree).mockResolvedValue([
      blob(".trespass.yml"),
      blob("src/app.ts"),
    ]);
    vi.mocked(getFileContent).mockImplementation((_ok, _o, _r, path) => {
      if (path === ".trespass.yml") {
        return Promise.resolve("min_severity: invalid_level");
      }
      return Promise.resolve("const x = 1;");
    });

    await runScan(makeInput());

    expect(findProgressStep("repo_config")?.status).toBe("warn");
    expect(findProgressStep("repo_config")?.detail).toContain("invalid_level");
  });

  it("persists AI/MCP findings with category 'ai' and forwards static context to LLM", async () => {
    vi.mocked(downloadRepoArchive).mockResolvedValue({
      commitSha: "cafe1234",
      totalFiles: 1,
      skippedBinary: 0,
      skippedLarge: 0,
      files: [
        {
          path: ".cursor/mcp.json",
          content: '{"mcpServers":{}}\n// line 2',
          size: 28,
        },
      ],
    });
    vi.mocked(scanFileForAiSecurity).mockReturnValue([
      {
        ruleId: "mcp-hardcoded-env-secret",
        title: "Hardcoded Secret in MCP Server",
        description: "mcp secret",
        severity: "critical",
        line: 1,
        snippet: '"GITHUB_TOKEN": "ghp_..."',
        remediation: "use env var",
      },
      {
        ruleId: "mcp-unpinned-npx",
        title: "Unpinned npx package",
        description: "unpinned",
        severity: "medium",
        line: 2,
        snippet: "npx -y foo",
        remediation: "pin version",
      },
    ]);
    vi.mocked(reviewFileWithLlm).mockResolvedValue({
      findings: [],
      error: null,
    });

    await runScan(
      makeInput({
        llmConfig: OPENAI_CONFIG,
      })
    );

    const findings = mockDb.getFindings();
    expect(findings).toHaveLength(2);
    expect(findings.every((f) => f.category === "ai")).toBe(true);
    expect(reviewFileWithLlm).toHaveBeenCalledWith(
      ".cursor/mcp.json",
      '{"mcpServers":{}}\n// line 2',
      OPENAI_CONFIG,
      [
        {
          category: "ai",
          line: 1,
          ruleId: "mcp-hardcoded-env-secret",
          severity: "critical",
          title: "Hardcoded Secret in MCP Server",
        },
        {
          category: "ai",
          line: 2,
          ruleId: "mcp-unpinned-npx",
          severity: "medium",
          title: "Unpinned npx package",
        },
      ]
    );
  });
});

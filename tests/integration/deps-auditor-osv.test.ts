import { auditDependencies } from "@server/services/scanner/deps-auditor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MOCK_VULN = {
  id: "GHSA-test-1234-abcd",
  summary: "Prototype pollution in lodash",
  details: "Attacker can pollute Object prototype.",
  aliases: ["CVE-2021-12345"],
  severity: [{ type: "CVSS_V3", score: "9.8" }],
  affected: [
    {
      ranges: [{ type: "SEMVER", events: [{ fixed: "4.17.21" }] }],
    },
  ],
};

describe("auditDependencies", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [{ vulns: [MOCK_VULN] }, { vulns: [] }],
        }),
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns empty array when no manifests provided", async () => {
    const result = await auditDependencies([]);
    expect(result).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns findings for vulnerable npm packages", async () => {
    const manifest = {
      type: "npm" as const,
      path: "package.json",
      content: JSON.stringify({
        dependencies: { lodash: "^4.17.20", zod: "3.22.0" },
      }),
    };

    const findings = await auditDependencies([manifest]);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.packageName).toBe("lodash");
    expect(findings[0]?.severity).toBe("critical"); // CVSS 9.8
    expect(findings[0]?.cveId).toBe("CVE-2021-12345");
    expect(findings[0]?.fixedIn).toBe("4.17.21");
  });

  it("maps CVSS 9.8 to critical severity", async () => {
    const manifest = {
      type: "npm" as const,
      path: "package.json",
      content: JSON.stringify({ dependencies: { lodash: "^4.17.20" } }),
    };
    const [finding] = await auditDependencies([manifest]);
    expect(finding?.severity).toBe("critical");
  });

  it("handles OSV API failure gracefully (continues without throwing)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 500 })
    );

    const manifest = {
      type: "npm" as const,
      path: "package.json",
      content: JSON.stringify({ dependencies: { lodash: "4.17.20" } }),
    };

    await expect(auditDependencies([manifest])).resolves.toEqual([]);
  });

  it("returns empty when OSV finds no vulnerabilities", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ results: [{ vulns: [] }] }),
      })
    );

    const manifest = {
      type: "npm" as const,
      path: "package.json",
      content: JSON.stringify({ dependencies: { "safe-pkg": "1.0.0" } }),
    };

    const findings = await auditDependencies([manifest]);
    expect(findings).toHaveLength(0);
  });

  it.each([
    { score: "8.5", expected: "high" },
    { score: "5.0", expected: "medium" },
    { score: "2.1", expected: "low" },
    { score: undefined, expected: "low" },
  ])("maps CVSS score $score to $expected severity", async ({
    score,
    expected,
  }) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [
            {
              vulns: [
                {
                  id: "GHSA-severity-test",
                  summary: "test vuln",
                  severity: score ? [{ type: "CVSS_V3", score }] : undefined,
                },
              ],
            },
          ],
        }),
      })
    );

    const manifest = {
      type: "npm" as const,
      path: "package.json",
      content: JSON.stringify({ dependencies: { lodash: "4.17.20" } }),
    };

    const [finding] = await auditDependencies([manifest]);
    expect(finding?.severity).toBe(expected);
  });

  it("returns no CVE id when aliases exist but none is CVE-prefixed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [
            {
              vulns: [
                {
                  id: "GHSA-only-alias",
                  summary: "test vuln",
                  aliases: ["GHSA-only-alias"],
                },
              ],
            },
          ],
        }),
      })
    );

    const manifest = {
      type: "npm" as const,
      path: "package.json",
      content: JSON.stringify({ dependencies: { lodash: "4.17.20" } }),
    };

    const [finding] = await auditDependencies([manifest]);
    expect(finding?.cveId).toBeNull();
  });

  it.each([
    { affected: [{ ranges: [{ events: [{ introduced: "0" }] }] }] },
    { affected: [{ ranges: [{}] }] },
    { affected: [{}] },
  ])("treats a fix-less advisory shape as having no fixed version", async (affected) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [{ vulns: [{ id: "GHSA-no-fix", ...affected }] }],
        }),
      })
    );

    const manifest = {
      type: "npm" as const,
      path: "package.json",
      content: JSON.stringify({ dependencies: { lodash: "4.17.20" } }),
    };

    const [finding] = await auditDependencies([manifest]);
    expect(finding?.fixedIn).toBeNull();
  });

  it("falls back to a generated title/remediation when no CVE alias or fix exists", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [
            {
              vulns: [
                {
                  id: "GHSA-no-cve-no-fix",
                  details: "Full advisory details.",
                },
              ],
            },
          ],
        }),
      })
    );

    const manifest = {
      type: "npm" as const,
      path: "package.json",
      content: JSON.stringify({ dependencies: { lodash: "4.17.20" } }),
    };

    const [finding] = await auditDependencies([manifest]);
    expect(finding?.cveId).toBeNull();
    expect(finding?.fixedIn).toBeNull();
    expect(finding?.title).toBe("Vulnerability in lodash");
    expect(finding?.description).toBe("Full advisory details.");
    expect(finding?.remediation).toBe(
      "Review GHSA-no-cve-no-fix and update lodash to a patched version."
    );
  });

  it("falls back to the summary, then a default, when details are absent", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [
            {
              vulns: [{ id: "GHSA-summary-only", summary: "Just a summary" }],
            },
          ],
        }),
      })
    );

    const manifest = {
      type: "npm" as const,
      path: "package.json",
      content: JSON.stringify({ dependencies: { lodash: "4.17.20" } }),
    };

    const [finding] = await auditDependencies([manifest]);
    expect(finding?.description).toBe("Just a summary");
  });

  it("falls back to a default description when neither details nor summary exist", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [{ vulns: [{ id: "GHSA-bare" }] }],
        }),
      })
    );

    const manifest = {
      type: "npm" as const,
      path: "package.json",
      content: JSON.stringify({ dependencies: { lodash: "4.17.20" } }),
    };

    const [finding] = await auditDependencies([manifest]);
    expect(finding?.description).toBe("See OSV entry for details.");
  });

  it("audits Python requirements alongside npm dependencies", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [
            { vulns: [] },
            {
              vulns: [
                {
                  id: "GHSA-django",
                  summary: "Django vuln",
                  severity: [{ type: "CVSS_V3", score: "6.0" }],
                },
              ],
            },
          ],
        }),
      })
    );

    const manifests = [
      {
        type: "npm" as const,
        path: "package.json",
        content: JSON.stringify({ dependencies: { "safe-pkg": "1.0.0" } }),
      },
      {
        type: "python" as const,
        path: "requirements.txt",
        content: "django==3.2.0\n",
      },
    ];

    const [finding] = await auditDependencies(manifests);
    expect(finding?.packageName).toBe("django");
    expect(finding?.ecosystem).toBe("python");
    expect(finding?.manifestPath).toBe("requirements.txt");
    expect(finding?.severity).toBe("medium");
  });

  it("hydrates minimal querybatch vulnerabilities via /v1/vulns/{id} and parses CVSS vectors", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith("/querybatch")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            results: [
              { vulns: [{ id: "GHSA-hydrated-1" }] },
              { vulns: [{ id: "GHSA-hydrated-1" }] },
            ],
          }),
        });
      }
      if (url.endsWith("/vulns/GHSA-hydrated-1")) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            id: "GHSA-hydrated-1",
            summary: "Remote code execution via template",
            details: "Full hydrated details.",
            aliases: ["CVE-2025-9999"],
            severity: [
              {
                type: "CVSS_V3",
                score: "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H",
              },
            ],
            affected: [
              { ranges: [{ type: "SEMVER", events: [{ fixed: "2.0.1" }] }] },
            ],
          }),
        });
      }
      return Promise.resolve({ ok: false, status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const manifests = [
      {
        type: "npm" as const,
        path: "pnpm-lock.yaml",
        content:
          "packages:\n  /pkg-a@1.0.0:\n    resolution: {}\n  /pkg-b@1.0.0:\n    resolution: {}\n",
      },
    ];

    const findings = await auditDependencies(manifests);
    expect(findings).toHaveLength(2);
    expect(findings[0]).toMatchObject({
      severity: "critical",
      cveId: "CVE-2025-9999",
      fixedIn: "2.0.1",
      manifestPath: "pnpm-lock.yaml",
      title: "Remote code execution via template",
    });
    // Hydration is deduplicated across duplicate vuln IDs
    const vulnCalls = fetchMock.mock.calls.filter(([u]) =>
      String(u).includes("/v1/vulns/")
    );
    expect(vulnCalls).toHaveLength(1);
  });

  it("falls back to database_specific.severity and survives hydration failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string) => {
        if (url.endsWith("/querybatch")) {
          return Promise.resolve({
            ok: true,
            json: async () => ({
              results: [
                {
                  vulns: [
                    {
                      id: "GHSA-db-spec",
                      summary: "Moderate issue",
                      database_specific: { severity: "MODERATE" },
                    },
                    { id: "GHSA-network-err" },
                    { id: "GHSA-http-err" },
                  ],
                },
              ],
            }),
          });
        }
        if (url.endsWith("/vulns/GHSA-network-err")) {
          return Promise.reject(new Error("timeout"));
        }
        return Promise.resolve({ ok: false, status: 503 });
      })
    );

    const findings = await auditDependencies([
      {
        type: "go" as const,
        path: "services/api/go.mod",
        content: "require github.com/acme/lib v1.0.0\n",
      },
    ]);

    expect(findings).toHaveLength(3);
    expect(findings[0]).toMatchObject({
      ecosystem: "go",
      manifestPath: "services/api/go.mod",
      severity: "medium",
    });
    expect(findings[1]?.severity).toBe("low");
    expect(findings[2]?.severity).toBe("low");
  });
});

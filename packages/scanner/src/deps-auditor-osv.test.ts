import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  auditDependencies,
  formatDependencyFindingDescription,
} from "./deps-auditor";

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

  it("filters out lower-major open-ended range false positives while keeping real matches", async () => {
    const nuxtAdvisory = {
      id: "GHSA-96x6-fvhx-49hg",
      summary: "Nuxt SSR issue",
      aliases: ["CVE-2026-128075"],
      severity: [{ type: "CVSS_V3", score: "5.3" }],
      affected: [
        {
          package: { name: "nuxt", ecosystem: "npm" },
          ranges: [
            {
              type: "SEMVER",
              events: [{ introduced: "4.0.0" }, { fixed: "4.6.4" }],
            },
            {
              type: "SEMVER",
              events: [{ introduced: "3.0.0" }],
            },
          ],
        },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [
            { vulns: [nuxtAdvisory] },
            { vulns: [nuxtAdvisory] },
            { vulns: [nuxtAdvisory] },
          ],
        }),
      })
    );

    const manifests = [
      {
        type: "npm" as const,
        path: "pnpm-lock.yaml",
        content: [
          "packages:",
          "  /nuxt@4.7.1:",
          "    resolution: {}",
          "  /nuxt@4.5.0:",
          "    resolution: {}",
          "  /nuxt@3.15.0:",
          "    resolution: {}",
        ].join("\n"),
      },
    ];

    const findings = await auditDependencies(manifests);
    expect(findings).toHaveLength(2);
    expect(findings.map((f) => f.installedVersion)).toEqual([
      "4.5.0",
      "3.15.0",
    ]);
    expect(findings[0]?.fixedIn).toBe("4.6.4");
    expect(findings[1]?.fixedIn).toBe("4.6.4");
  });

  it("selects the fixed version matching the installed major/minor branch", async () => {
    const wsVuln = {
      id: "GHSA-37g9-w4hg-h9qr",
      summary: "ws DoS",
      aliases: ["CVE-2026-140009"],
      affected: [
        {
          package: { name: "ws", ecosystem: "npm" },
          ranges: [
            {
              type: "SEMVER",
              events: [{ introduced: "0" }, { fixed: "5.2.8" }],
            },
            {
              type: "SEMVER",
              events: [{ introduced: "8.0.0" }, { fixed: "8.23.0" }],
            },
          ],
        },
      ],
    };
    const honoVuln = {
      id: "GHSA-jpvv-r467-5p4w",
      summary: "Hono node-server issue",
      aliases: ["CVE-2026-126210"],
      affected: [
        {
          package: { name: "@hono/node-server", ecosystem: "npm" },
          ranges: [
            {
              type: "SEMVER",
              events: [{ introduced: "2.0.0" }, { fixed: "2.1.6" }],
            },
            {
              type: "SEMVER",
              events: [{ introduced: "0" }, { fixed: "1.19.18" }],
            },
          ],
        },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [{ vulns: [honoVuln] }, { vulns: [wsVuln] }],
        }),
      })
    );

    const manifests = [
      {
        type: "npm" as const,
        path: "pnpm-lock.yaml",
        content: [
          "packages:",
          "  /@hono/node-server@1.19.14:",
          "    resolution: {}",
          "  /ws@8.21.0:",
          "    resolution: {}",
        ].join("\n"),
      },
    ];

    const findings = await auditDependencies(manifests);
    expect(findings).toHaveLength(2);
    expect(findings[0]).toMatchObject({
      packageName: "@hono/node-server",
      fixedIn: "1.19.18",
    });
    expect(findings[1]).toMatchObject({
      packageName: "ws",
      fixedIn: "8.23.0",
    });
  });

  it("formats dependency descriptions with metadata at the top and truncates long advisories", () => {
    const formatted = formatDependencyFindingDescription({
      cveId: "CVE-2026-99999",
      description: "A".repeat(10_000),
      ecosystem: "npm",
      fixedIn: "8.23.0",
      installedVersion: "8.21.0",
      manifestPath: "pnpm-lock.yaml",
      packageName: "ws",
      remediation: "Update ws to version 8.23.0 or later.",
      severity: "high",
      title: "ws DoS",
    });

    expect(formatted.length).toBeLessThanOrEqual(3500);
    expect(
      formatted.startsWith(
        "Package: ws@8.21.0\nCVE: CVE-2026-99999\nFixed in: 8.23.0\n\n"
      )
    ).toBe(true);
    expect(formatted).toContain("... (truncated; see full OSV advisory)");

    const headerOnly = formatDependencyFindingDescription({
      cveId: null,
      description: "   ",
      ecosystem: "npm",
      fixedIn: null,
      installedVersion: "1.0.0",
      manifestPath: "package.json",
      packageName: "pkg",
      remediation: "Upgrade pkg",
      severity: "low",
      title: "pkg issue",
    });
    expect(headerOnly).toBe("Package: pkg@1.0.0");

    const hugeHeader = formatDependencyFindingDescription({
      cveId: "CVE-2026-99999",
      description: "details",
      ecosystem: "npm",
      fixedIn: "1.0.1",
      installedVersion: "1.0.0",
      manifestPath: "package.json",
      packageName: "p".repeat(3600),
      remediation: "Upgrade",
      severity: "low",
      title: "issue",
    });
    expect(hugeHeader).toHaveLength(3500);
  });

  it("handles prerelease versions, last_affected, limit, explicit versions, and non-semver fallbacks", async () => {
    const prereleaseVuln = {
      id: "GHSA-pre-1",
      affected: [
        {
          package: { name: "other-pkg", ecosystem: "npm" },
          ranges: [
            {
              type: "SEMVER",
              events: [{ introduced: "0" }, { fixed: "9.9.9" }],
            },
          ],
        },
        {
          package: { name: "pre-pkg", ecosystem: "npm" },
          versions: ["1.0.0-alpha.1"],
          ranges: [
            {
              type: "SEMVER",
              events: [
                { introduced: "1.0.0-alpha.1" },
                { fixed: "1.0.0-alpha.2" },
              ],
            },
            {
              type: "SEMVER",
              events: [
                { introduced: "1.0.0-1" },
                { last_affected: "1.0.0-alpha" },
              ],
            },
            {
              type: "SEMVER",
              events: [{ introduced: "2.0.0" }, { limit: "2.1.0" }],
            },
            {
              type: "ECOSYSTEM",
              events: [{ introduced: "0" }, { fixed: "99.0.0" }],
            },
          ],
        },
      ],
    };

    const nonSemverVuln = {
      id: "GHSA-nonsemver",
      affected: [
        {
          ranges: [{ type: "ECOSYSTEM", events: [{ fixed: "2.0.0" }] }],
        },
      ],
    };

    const sameIntroVuln = {
      id: "GHSA-same-intro",
      affected: [
        {
          package: { name: "multi-fix", ecosystem: "npm" },
          ranges: [
            {
              type: "SEMVER",
              events: [{ introduced: "1.0.0" }, { fixed: "1.2.0" }],
            },
            {
              type: "SEMVER",
              events: [{ introduced: "1.0.0" }, { fixed: "1.1.0" }],
            },
            {
              type: "SEMVER",
              events: [{ introduced: "1.2.0" }, { fixed: "1.8.0" }],
            },
            {
              type: "SEMVER",
              events: [{ introduced: "2.0.0" }, { fixed: "2.1.0" }],
            },
          ],
        },
      ],
    };

    const consecutiveIntroVuln = {
      id: "GHSA-consec-intro",
      affected: [
        {
          package: { name: "consec-pkg", ecosystem: "npm" },
          ranges: [
            {
              type: "SEMVER",
              events: [
                { introduced: "0" },
                { introduced: "1.0.0" },
                { fixed: "1.0.1" },
              ],
            },
            {
              type: "SEMVER",
              events: [
                { introduced: "2.0.0-alpha.1" },
                { fixed: "2.0.0-alpha" },
              ],
            },
            {
              type: "SEMVER",
              events: [{ introduced: "3.0.0-alpha" }, { fixed: "3.0.0-1" }],
            },
            {
              type: "SEMVER",
              events: [{ limit: "9.0.0" }],
            },
            {
              type: "SEMVER",
              events: [
                { introduced: "4.0.0-alpha" },
                { fixed: "4.0.0-alpha.1" },
              ],
            },
            {
              type: "SEMVER",
              events: [
                { introduced: "4.0.0-alpha.1" },
                { fixed: "4.0.0-alpha" },
              ],
            },
            {
              type: "SEMVER",
              events: [{ introduced: "4.0.0" }, { fixed: "4.1.0" }],
            },
          ],
        },
      ],
    };

    const nonSemverNoFixVuln = {
      id: "GHSA-nonsemver-nofix",
      affected: [
        { ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }] }] },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [
            { vulns: [prereleaseVuln] },
            { vulns: [prereleaseVuln] },
            { vulns: [prereleaseVuln] },
            { vulns: [prereleaseVuln] },
            { vulns: [sameIntroVuln] },
            { vulns: [sameIntroVuln] },
            { vulns: [sameIntroVuln] },
            { vulns: [consecutiveIntroVuln] },
            { vulns: [consecutiveIntroVuln] },
            { vulns: [consecutiveIntroVuln] },
            { vulns: [consecutiveIntroVuln] },
            { vulns: [prereleaseVuln] },
            { vulns: [nonSemverVuln] },
            { vulns: [nonSemverNoFixVuln] },
          ],
        }),
      })
    );

    const manifests = [
      {
        type: "npm" as const,
        path: "pnpm-lock.yaml",
        content: [
          "packages:",
          "  /pre-pkg@1.0.0-alpha.1:",
          "    resolution: {}",
          "  /pre-pkg@1.0.0-2:",
          "    resolution: {}",
          "  /pre-pkg@2.0.5:",
          "    resolution: {}",
          "  /pre-pkg@2.2.0:",
          "    resolution: {}",
          "  /multi-fix@1.0.5:",
          "    resolution: {}",
          "  /multi-fix@1.5.0:",
          "    resolution: {}",
          "  /multi-fix@0.9.0:",
          "    resolution: {}",
          "  /consec-pkg@1.0.0:",
          "    resolution: {}",
          "  /consec-pkg@4.0.0-alpha:",
          "    resolution: {}",
          "  /consec-pkg@4.0.0-alpha.0:",
          "    resolution: {}",
          "  /consec-pkg@4.0.0:",
          "    resolution: {}",
          "  /unmatched-pkg@1.0.0:",
          "    resolution: {}",
        ].join("\n"),
      },
      {
        type: "python" as const,
        path: "requirements.txt",
        content: "raw-pkg==1.0\nraw-pkg-2==1.0\n",
      },
    ];

    const findings = await auditDependencies(manifests);
    expect(findings.length).toBeGreaterThanOrEqual(4);
    expect(findings.find((f) => f.packageName === "multi-fix")?.fixedIn).toBe(
      "1.1.0"
    );
    expect(findings.find((f) => f.packageName === "raw-pkg")?.fixedIn).toBe(
      "2.0.0"
    );
    expect(
      findings.find((f) => f.installedVersion === "2.2.0")?.fixedIn
    ).toBeNull();
  });
});

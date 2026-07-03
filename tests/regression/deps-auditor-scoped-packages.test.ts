import { auditDependencies } from "@server/services/scanner/deps-auditor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Regression pin: `auditDependencies` used to split its internal
 * `${name}@${version}` map key on the FIRST "@", which mangles scoped npm
 * packages (e.g. "@babel/core") into packageName="" and installedVersion
 * being the rest of the scope. It must split on the LAST "@" instead.
 */
describe("regression: scoped npm packages report the correct name and version", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [
            {
              vulns: [
                {
                  id: "GHSA-scoped-0001",
                  summary: "Prototype pollution",
                  aliases: ["CVE-2024-0001"],
                  severity: [{ type: "CVSS_V3", score: "9.1" }],
                },
              ],
            },
          ],
        }),
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the full scoped package name and correct version", async () => {
    const manifest = {
      type: "npm" as const,
      path: "package.json",
      content: JSON.stringify({
        dependencies: { "@babel/core": "^7.24.0" },
      }),
    };

    const [finding] = await auditDependencies([manifest]);

    expect(finding?.packageName).toBe("@babel/core");
    expect(finding?.installedVersion).toBe("7.24.0");
    expect(finding?.ecosystem).toBe("npm");
  });
});

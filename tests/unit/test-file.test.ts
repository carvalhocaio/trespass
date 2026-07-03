import { isTestFile } from "@server/services/scanner/test-file";
import { describe, expect, it } from "vitest";

describe("isTestFile", () => {
  it.each([
    "packages/db/src/index.test.ts",
    "packages/env/src/server.test.ts",
    "packages/auth/src/index.test.ts",
    "tests/functional/routes-scans.test.ts",
    "__tests__/foo.ts",
    "__test__/foo.ts",
    "spec/foo.ts",
    "tests/foo.ts",
    "src/__tests__/foo.test.ts",
    "component.spec.tsx",
    "helper.test.cjs",
  ])("returns true for test path %s", (path) => {
    expect(isTestFile(path)).toBe(true);
  });

  it.each([
    "packages/db/src/index.ts",
    "apps/server/src/services/scanner/secrets-detector.ts",
    "src/config.ts",
    "src/latest.ts",
    "attestation/foo.ts",
  ])("returns false for production path %s", (path) => {
    expect(isTestFile(path)).toBe(false);
  });
});

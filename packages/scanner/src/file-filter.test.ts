import { describe, expect, it } from "vitest";
import {
  detectManifestType,
  isSkippedPath,
  shouldScanFile,
} from "./file-filter";

describe("file-filter", () => {
  it("skips vendor, build, and VCS directories", () => {
    expect(isSkippedPath("node_modules/pkg/index.js")).toBe(true);
    expect(isSkippedPath(".git/config")).toBe(true);
    expect(isSkippedPath("dist/out.js")).toBe(true);
    expect(isSkippedPath("apps/web/.output/server/index.mjs")).toBe(true);
    expect(isSkippedPath("src/app.ts")).toBe(false);
  });

  it("filters scannable code files and excludes .trespass.yml", () => {
    expect(shouldScanFile("src/app.ts")).toBe(true);
    expect(shouldScanFile("app/main.py")).toBe(true);
    expect(shouldScanFile("apps/web/app/pages/index.vue")).toBe(true);
    expect(shouldScanFile("src/App.svelte")).toBe(true);
    expect(shouldScanFile("public/index.html")).toBe(true);
    expect(shouldScanFile("Dockerfile")).toBe(true);
    expect(shouldScanFile("Dockerfile.prod")).toBe(true);
    expect(shouldScanFile("deploy/app.dockerfile")).toBe(true);
    expect(shouldScanFile(".trespass.yml")).toBe(false);
    expect(shouldScanFile(".trespass.yaml")).toBe(false);
    expect(shouldScanFile("node_modules/pkg/index.js")).toBe(false);
    expect(shouldScanFile("README.md")).toBe(false);
    expect(shouldScanFile("Makefile")).toBe(false);
  });

  it("detects supported manifest and lockfile ecosystems", () => {
    expect(detectManifestType("package.json")).toBe("npm");
    expect(detectManifestType("apps/web/pnpm-lock.yaml")).toBe("npm");
    expect(detectManifestType("uv.lock")).toBe("python");
    expect(detectManifestType("requirements.txt")).toBe("python");
    expect(detectManifestType("go.mod")).toBe("go");
    expect(detectManifestType("Cargo.lock")).toBe("cargo");
    expect(detectManifestType("src/index.ts")).toBeNull();
    expect(detectManifestType("dir/")).toBeNull();
  });
});

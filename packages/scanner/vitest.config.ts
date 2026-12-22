import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: ["src/**/*.test.ts"],
      reporter: ["text", "html", "json-summary"],
      thresholds: {
        lines: 99,
        functions: 100,
        statements: 99,
        // Re-pinned on the Vitest 3 -> 4 upgrade (2026-12-22): v4 counts
        // branches differently, so the unchanged suite (94 under v3) now
        // measures 92.52. Never lower this to make CI pass.
        branches: 92.52,
      },
    },
  },
});

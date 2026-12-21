import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/**"],
      exclude: ["src/bin.ts", "src/**/*.test.ts"],
      reporter: ["text", "html", "json-summary"],
      thresholds: {
        lines: 95,
        functions: 100,
        statements: 95,
        branches: 90,
      },
    },
  },
});

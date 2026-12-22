import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "happy-dom",
    globals: true,
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      allowExternal: true,
      include: ["app/**/*.ts", "server/**/*.ts"],
      reporter: ["text", "html", "json-summary"],
      thresholds: {
        // These are a floor, not a goal. They are pinned to the exact
        // aggregate this suite currently achieves, truncated down —
        // coverage starts low because most of app/ and server/ is not
        // yet exercised (issue #185). Verify with `pnpm test` before
        // raising these — never lower them to make CI pass.
        lines: 3,
        functions: 17,
        statements: 3,
        branches: 35,
      },
    },
  },
});

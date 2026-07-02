import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@server": resolve(__dirname, "../apps/server/src"),
    },
  },
  test: {
    globals: true,
    environment: "node",
    env: {
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
      BETTER_AUTH_SECRET: "test-secret-exactly-32-chars-123",
      BETTER_AUTH_URL: "http://localhost:3000",
      CORS_ORIGIN: "http://localhost:3001",
      GITHUB_CLIENT_ID: "test-client-id",
      GITHUB_CLIENT_SECRET: "test-client-secret",
      SECRET_ENCRYPTION_KEY: "a".repeat(64),
      NODE_ENV: "test",
    },
    coverage: {
      provider: "v8",
      allowExternal: true,
      include: ["**/apps/server/src/**"],
      reporter: ["text", "html", "json-summary"],
      thresholds: {
        // Phase 4 target: services/scanner/index.ts is fully exercised.
        // Statements/functions/lines are pinned at 100. Branches sit at 99
        // (101/102): the single uncovered branch on line 59 —
        // `path.split(".").pop()?.toLowerCase() ?? ""` — is unreachable
        // because `String.prototype.split` never yields an empty array, so
        // `.pop()` is never nullish. Closing it would require editing
        // production, which is out of scope for a tests-only phase.
        // The glob is matched against the file path relative to this config's
        // directory, hence the leading `../`.
        "../apps/server/src/services/scanner/index.ts": {
          branches: 99,
          functions: 100,
          lines: 100,
          statements: 100,
        },
      },
    },
  },
});

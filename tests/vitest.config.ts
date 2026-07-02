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
      include: ["../apps/server/src/**"],
      reporter: ["text", "html", "json-summary"],
      // Thresholds intentionally low/absent here — the server only reaches
      // 100% in Phase 4. They ratchet up phase by phase.
    },
  },
});

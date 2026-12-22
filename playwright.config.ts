import { defineConfig, devices } from "@playwright/test";

const PORT = process.env.E2E_PORT ?? "3100";
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "node apps/web/.output/server/index.mjs",
    url: `${baseURL}/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
    env: {
      HOST: "127.0.0.1",
      PORT,
      NODE_ENV: "production",
      NUXT_TELEMETRY_DISABLED: "1",
      DATABASE_URL:
        process.env.DATABASE_URL ??
        "postgresql://test:test@127.0.0.1:5432/test",
      BETTER_AUTH_SECRET:
        process.env.BETTER_AUTH_SECRET ??
        "e2e-test-secret-with-at-least-32-chars",
      BETTER_AUTH_URL: baseURL,
      CORS_ORIGIN: baseURL,
      NUXT_PUBLIC_SERVER_URL: baseURL,
      GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID ?? "e2e-client-id",
      GITHUB_CLIENT_SECRET:
        process.env.GITHUB_CLIENT_SECRET ?? "e2e-client-secret",
      SECRET_ENCRYPTION_KEY:
        process.env.SECRET_ENCRYPTION_KEY ?? "a".repeat(64),
    },
  },
});

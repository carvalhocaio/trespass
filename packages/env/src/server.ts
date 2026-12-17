import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createEnv } from "@t3-oss/env-core";
import dotenv from "dotenv";
import { z } from "zod";

function findRootEnv(): string | undefined {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, ".env");
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  return;
}

if (!process.env.VITEST) {
  const envPath = findRootEnv();
  if (envPath) {
    dotenv.config({ path: envPath });
  }
}

export const env = createEnv({
  server: {
    DATABASE_URL: z.string().min(1),
    BETTER_AUTH_SECRET: z.string().min(32),
    BETTER_AUTH_URL: z.url(),
    CORS_ORIGIN: z.url(),
    NODE_ENV: z
      .enum(["development", "production", "test"])
      .default("development"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    // GitHub OAuth
    GITHUB_CLIENT_ID: z.string().min(1),
    GITHUB_CLIENT_SECRET: z.string().min(1),
    // AES-256-GCM key for encrypting secrets at rest.
    // Must be 64 hex chars: anything else decodes to an undersized key buffer.
    SECRET_ENCRYPTION_KEY: z
      .string()
      .regex(
        /^[0-9a-f]{64}$/i,
        "SECRET_ENCRYPTION_KEY must be 64 hexadecimal characters (32 bytes)"
      ),
    // Minutes after which a still-"running" scan is treated as orphaned
    // (worker died) and recovered as timed out.
    SCAN_STUCK_THRESHOLD_MINUTES: z.coerce
      .number()
      .int()
      .positive()
      .default(30),
    // Sentry DSN for error tracking. Optional: dev/test/CI run without it.
    SENTRY_DSN: z.url().optional(),
  },
  runtimeEnv: process.env,
  skipValidation: !!process.env.SKIP_ENV_VALIDATION,
  emptyStringAsUndefined: true,
});

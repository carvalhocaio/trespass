import "dotenv/config";
import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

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
    // AES-256-GCM key for encrypting secrets at rest (64 hex chars = 32 bytes)
    SECRET_ENCRYPTION_KEY: z.string().length(64),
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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const INVALID_ENV_ERROR = /Invalid environment variables/;

const MANAGED_KEYS = [
  "NUXT_PUBLIC_SERVER_URL",
  "NUXT_PUBLIC_SENTRY_DSN",
  "SKIP_ENV_VALIDATION",
] as const;

type EnvOverrides = Record<string, string | undefined>;

function loadWebEnv(overrides: EnvOverrides) {
  for (const key of MANAGED_KEYS) {
    delete process.env[key];
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  return import("./web");
}

describe("env/web", () => {
  let snapshot: NodeJS.ProcessEnv;

  beforeEach(() => {
    snapshot = { ...process.env };
    vi.resetModules();
  });

  afterEach(() => {
    process.env = snapshot;
  });

  it("parses a valid NUXT_PUBLIC_SERVER_URL", async () => {
    const { env } = await loadWebEnv({
      NUXT_PUBLIC_SERVER_URL: "http://localhost:3000",
    });
    expect(env.NUXT_PUBLIC_SERVER_URL).toBe("http://localhost:3000");
  });

  it("throws when NUXT_PUBLIC_SERVER_URL is not a valid URL", async () => {
    await expect(
      loadWebEnv({ NUXT_PUBLIC_SERVER_URL: "not-a-url" })
    ).rejects.toThrow(INVALID_ENV_ERROR);
  });

  it("throws when NUXT_PUBLIC_SERVER_URL is missing", async () => {
    await expect(
      loadWebEnv({ NUXT_PUBLIC_SERVER_URL: undefined })
    ).rejects.toThrow(INVALID_ENV_ERROR);
  });

  it("bypasses validation when SKIP_ENV_VALIDATION is set", async () => {
    const { env } = await loadWebEnv({
      SKIP_ENV_VALIDATION: "true",
      NUXT_PUBLIC_SERVER_URL: "not-a-url",
    });
    expect(env.NUXT_PUBLIC_SERVER_URL).toBe("not-a-url");
  });

  it("parses optional NUXT_PUBLIC_SENTRY_DSN when valid", async () => {
    const { env } = await loadWebEnv({
      NUXT_PUBLIC_SERVER_URL: "http://localhost:3000",
      NUXT_PUBLIC_SENTRY_DSN: "https://key@o1.ingest.sentry.io/1",
    });
    expect(env.NUXT_PUBLIC_SENTRY_DSN).toBe(
      "https://key@o1.ingest.sentry.io/1"
    );
  });

  it("throws when NUXT_PUBLIC_SENTRY_DSN is not a valid URL", async () => {
    await expect(
      loadWebEnv({
        NUXT_PUBLIC_SERVER_URL: "http://localhost:3000",
        NUXT_PUBLIC_SENTRY_DSN: "not-a-dsn",
      })
    ).rejects.toThrow(INVALID_ENV_ERROR);
  });
});

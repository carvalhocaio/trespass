import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const INVALID_ENV_ERROR = /Invalid environment variables/;

const VALID_SERVER_ENV = {
  DATABASE_URL: "postgres://user:pass@localhost:5432/trespass",
  BETTER_AUTH_SECRET: "a".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
  CORS_ORIGIN: "http://localhost:3001",
  GITHUB_CLIENT_ID: "gh-client-id",
  GITHUB_CLIENT_SECRET: "gh-client-secret",
  SECRET_ENCRYPTION_KEY: "a".repeat(64),
} as const;

const MANAGED_KEYS = [
  ...Object.keys(VALID_SERVER_ENV),
  "NODE_ENV",
  "LOG_LEVEL",
  "SCAN_STUCK_THRESHOLD_MINUTES",
  "SENTRY_DSN",
  "SKIP_ENV_VALIDATION",
] as const;

type EnvOverrides = Record<string, string | undefined>;

function loadServerEnv(overrides: EnvOverrides = {}) {
  for (const key of MANAGED_KEYS) {
    delete process.env[key];
  }
  const merged: EnvOverrides = { ...VALID_SERVER_ENV, ...overrides };
  for (const [key, value] of Object.entries(merged)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  return import("./server");
}

describe("env/server", () => {
  let snapshot: NodeJS.ProcessEnv;

  beforeEach(() => {
    snapshot = { ...process.env };
    vi.resetModules();
  });

  afterEach(() => {
    process.env = snapshot;
  });

  it("throws when DATABASE_URL is missing", async () => {
    await expect(loadServerEnv({ DATABASE_URL: undefined })).rejects.toThrow(
      INVALID_ENV_ERROR
    );
  });

  it("throws when BETTER_AUTH_SECRET is shorter than 32 chars", async () => {
    await expect(
      loadServerEnv({ BETTER_AUTH_SECRET: "a".repeat(31) })
    ).rejects.toThrow(INVALID_ENV_ERROR);
  });

  it("throws when BETTER_AUTH_URL is not a valid URL", async () => {
    await expect(
      loadServerEnv({ BETTER_AUTH_URL: "not-a-url" })
    ).rejects.toThrow(INVALID_ENV_ERROR);
  });

  it("throws when CORS_ORIGIN is not a valid URL", async () => {
    await expect(loadServerEnv({ CORS_ORIGIN: "not-a-url" })).rejects.toThrow(
      INVALID_ENV_ERROR
    );
  });

  it("throws when SECRET_ENCRYPTION_KEY is not 64 chars", async () => {
    await expect(
      loadServerEnv({ SECRET_ENCRYPTION_KEY: "a".repeat(63) })
    ).rejects.toThrow(INVALID_ENV_ERROR);
  });

  it("throws when SECRET_ENCRYPTION_KEY is 64 non-hex chars", async () => {
    // 64 chars long but not decodable as 32 bytes — the length check alone
    // used to let this through and yield an undersized AES key.
    await expect(
      loadServerEnv({ SECRET_ENCRYPTION_KEY: "z".repeat(64) })
    ).rejects.toThrow(INVALID_ENV_ERROR);
  });

  it("throws when SECRET_ENCRYPTION_KEY mixes hex with one non-hex char", async () => {
    await expect(
      loadServerEnv({ SECRET_ENCRYPTION_KEY: `${"a".repeat(63)}g` })
    ).rejects.toThrow(INVALID_ENV_ERROR);
  });

  it("accepts an uppercase hex SECRET_ENCRYPTION_KEY", async () => {
    const key = "ABCDEF01".repeat(8);
    const { env } = await loadServerEnv({ SECRET_ENCRYPTION_KEY: key });
    expect(env.SECRET_ENCRYPTION_KEY).toBe(key);
  });

  it("throws when a required GitHub credential is missing", async () => {
    await expect(
      loadServerEnv({ GITHUB_CLIENT_ID: undefined })
    ).rejects.toThrow(INVALID_ENV_ERROR);
  });

  it("applies default NODE_ENV and LOG_LEVEL when omitted", async () => {
    const { env } = await loadServerEnv({
      NODE_ENV: undefined,
      LOG_LEVEL: undefined,
    });
    expect(env.NODE_ENV).toBe("development");
    expect(env.LOG_LEVEL).toBe("info");
  });

  it("honors explicit NODE_ENV and LOG_LEVEL values", async () => {
    const { env } = await loadServerEnv({
      NODE_ENV: "production",
      LOG_LEVEL: "debug",
    });
    expect(env.NODE_ENV).toBe("production");
    expect(env.LOG_LEVEL).toBe("debug");
  });

  it("defaults SCAN_STUCK_THRESHOLD_MINUTES to 30 when omitted", async () => {
    const { env } = await loadServerEnv({
      SCAN_STUCK_THRESHOLD_MINUTES: undefined,
    });
    expect(env.SCAN_STUCK_THRESHOLD_MINUTES).toBe(30);
  });

  it("coerces a custom SCAN_STUCK_THRESHOLD_MINUTES to a number", async () => {
    const { env } = await loadServerEnv({
      SCAN_STUCK_THRESHOLD_MINUTES: "45",
    });
    expect(env.SCAN_STUCK_THRESHOLD_MINUTES).toBe(45);
  });

  it("throws when SCAN_STUCK_THRESHOLD_MINUTES is not positive", async () => {
    await expect(
      loadServerEnv({ SCAN_STUCK_THRESHOLD_MINUTES: "0" })
    ).rejects.toThrow(INVALID_ENV_ERROR);
  });

  it("accepts a valid SENTRY_DSN URL", async () => {
    const { env } = await loadServerEnv({
      SENTRY_DSN: "https://key@o1.ingest.sentry.io/1",
    });
    expect(env.SENTRY_DSN).toBe("https://key@o1.ingest.sentry.io/1");
  });

  it("leaves SENTRY_DSN undefined when omitted", async () => {
    const { env } = await loadServerEnv({ SENTRY_DSN: undefined });
    expect(env.SENTRY_DSN).toBeUndefined();
  });

  it("throws when SENTRY_DSN is not a valid URL", async () => {
    await expect(loadServerEnv({ SENTRY_DSN: "not-a-url" })).rejects.toThrow(
      INVALID_ENV_ERROR
    );
  });

  it("parses a fully valid environment", async () => {
    const { env } = await loadServerEnv();
    expect(env.DATABASE_URL).toBe(VALID_SERVER_ENV.DATABASE_URL);
    expect(env.BETTER_AUTH_SECRET).toBe(VALID_SERVER_ENV.BETTER_AUTH_SECRET);
    expect(env.BETTER_AUTH_URL).toBe(VALID_SERVER_ENV.BETTER_AUTH_URL);
    expect(env.CORS_ORIGIN).toBe(VALID_SERVER_ENV.CORS_ORIGIN);
    expect(env.GITHUB_CLIENT_ID).toBe(VALID_SERVER_ENV.GITHUB_CLIENT_ID);
    expect(env.GITHUB_CLIENT_SECRET).toBe(
      VALID_SERVER_ENV.GITHUB_CLIENT_SECRET
    );
    expect(env.SECRET_ENCRYPTION_KEY).toBe(
      VALID_SERVER_ENV.SECRET_ENCRYPTION_KEY
    );
  });

  it("treats empty strings as undefined and throws", async () => {
    await expect(loadServerEnv({ DATABASE_URL: "" })).rejects.toThrow(
      INVALID_ENV_ERROR
    );
  });

  it("bypasses validation when SKIP_ENV_VALIDATION is set", async () => {
    const { env } = await loadServerEnv({
      SKIP_ENV_VALIDATION: "true",
      DATABASE_URL: undefined,
      BETTER_AUTH_URL: "not-a-url",
      SECRET_ENCRYPTION_KEY: "too-short",
    });
    expect(env.BETTER_AUTH_URL).toBe("not-a-url");
    expect(env.SECRET_ENCRYPTION_KEY).toBe("too-short");
  });
});

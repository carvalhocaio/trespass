import {
  account,
  session as sessionTable,
  user,
  verification,
} from "@trespass/db/schema/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

const DRIZZLE_TABLE_NAME = Symbol.for("drizzle:Name");

function tableName(table: unknown): unknown {
  return (table as Record<symbol, unknown>)[DRIZZLE_TABLE_NAME];
}

const FAKE_ENV = {
  CORS_ORIGIN: "http://localhost:3001",
  GITHUB_CLIENT_ID: "gh-client-id",
  GITHUB_CLIENT_SECRET: "gh-client-secret",
  BETTER_AUTH_SECRET: "a".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
} as const;

const { betterAuthCalls, BETTER_AUTH_RESULT } = vi.hoisted(() => {
  const calls: unknown[] = [];
  return {
    betterAuthCalls: calls,
    BETTER_AUTH_RESULT: { __brand: "auth-instance" },
  };
});

const { adapterCalls, ADAPTER_RESULT } = vi.hoisted(() => {
  const calls: unknown[][] = [];
  return {
    adapterCalls: calls,
    ADAPTER_RESULT: { __brand: "drizzle-adapter" },
  };
});

const { FAKE_DB } = vi.hoisted(() => ({ FAKE_DB: { __brand: "db" } }));

vi.mock("better-auth", () => ({
  betterAuth: (config: unknown) => {
    betterAuthCalls.push(config);
    return BETTER_AUTH_RESULT;
  },
}));

vi.mock("better-auth/adapters/drizzle", () => ({
  drizzleAdapter: (...args: unknown[]) => {
    adapterCalls.push(args);
    return ADAPTER_RESULT;
  },
}));

vi.mock("@trespass/db", () => ({ createDb: () => FAKE_DB }));

vi.mock("@trespass/env/server", () => ({ env: FAKE_ENV }));

interface AuthConfig {
  account: { encryptOAuthTokens: boolean };
  advanced: {
    defaultCookieAttributes: {
      sameSite: string;
      secure: boolean;
      httpOnly: boolean;
    };
  };
  baseURL: string;
  database: unknown;
  emailAndPassword: { enabled: boolean };
  rateLimit: { window: number; max: number; storage: string };
  secret: string;
  session: { cookieCache: { enabled: boolean; maxAge: number } };
  socialProviders: {
    github: { clientId: string; clientSecret: string };
  };
  trustedOrigins: string[];
  user: { additionalFields: Record<string, unknown> };
}

async function loadAuthConfig(): Promise<AuthConfig> {
  await import("./index");
  return betterAuthCalls.at(-1) as AuthConfig;
}

describe("auth/createAuth", () => {
  beforeEach(() => {
    betterAuthCalls.length = 0;
    adapterCalls.length = 0;
    vi.resetModules();
  });

  it("returns the betterAuth instance from createAuth", async () => {
    const { createAuth } = await import("./index");
    expect(createAuth()).toBe(BETTER_AUTH_RESULT);
  });

  it("exports auth as the betterAuth instance", async () => {
    const { auth } = await import("./index");
    expect(auth).toBe(BETTER_AUTH_RESULT);
  });

  it("wires the drizzle adapter with pg provider and auth schema", async () => {
    await import("./index");

    expect(adapterCalls.length).toBeGreaterThanOrEqual(1);
    const [dbArg, optionsArg] = adapterCalls[0];
    expect(dbArg).toBe(FAKE_DB);

    const options = optionsArg as {
      provider: string;
      schema: Record<string, unknown>;
    };
    expect(options.provider).toBe("pg");
    expect(Object.keys(options.schema)).toEqual([
      "user",
      "session",
      "account",
      "verification",
    ]);
    expect(tableName(options.schema.user)).toBe(tableName(user));
    expect(tableName(options.schema.session)).toBe(tableName(sessionTable));
    expect(tableName(options.schema.account)).toBe(tableName(account));
    expect(tableName(options.schema.verification)).toBe(
      tableName(verification)
    );
  });

  it("passes the adapter result as the database config", async () => {
    const config = await loadAuthConfig();
    expect(config.database).toBe(ADAPTER_RESULT);
  });

  it("sets trustedOrigins from CORS_ORIGIN", async () => {
    const config = await loadAuthConfig();
    expect(config.trustedOrigins).toEqual([FAKE_ENV.CORS_ORIGIN]);
  });

  it("disables email and password authentication", async () => {
    const config = await loadAuthConfig();
    expect(config.emailAndPassword).toEqual({ enabled: false });
  });

  it("configures global in-memory rate limiting", async () => {
    const config = await loadAuthConfig();
    expect(config.rateLimit).toEqual({
      window: 60,
      max: 60,
      storage: "memory",
    });
  });

  it("configures the github social provider from env", async () => {
    const config = await loadAuthConfig();
    expect(config.socialProviders.github).toEqual({
      clientId: FAKE_ENV.GITHUB_CLIENT_ID,
      clientSecret: FAKE_ENV.GITHUB_CLIENT_SECRET,
    });
  });

  it("declares github additional user fields", async () => {
    const config = await loadAuthConfig();
    expect(config.user.additionalFields).toEqual({
      githubId: {
        type: "number",
        required: false,
        input: false,
        fieldName: "githubId",
      },
      githubLogin: {
        type: "string",
        required: false,
        input: false,
        fieldName: "githubLogin",
      },
    });
  });

  it("sets the secret and baseURL from env", async () => {
    const config = await loadAuthConfig();
    expect(config.secret).toBe(FAKE_ENV.BETTER_AUTH_SECRET);
    expect(config.baseURL).toBe(FAKE_ENV.BETTER_AUTH_URL);
  });

  it("configures secure default cookie attributes", async () => {
    const config = await loadAuthConfig();
    expect(config.advanced.defaultCookieAttributes).toEqual({
      sameSite: "lax",
      secure: true,
      httpOnly: true,
    });
  });

  it("enables session cookie cache with a 5 minute max age", async () => {
    const config = await loadAuthConfig();
    expect(config.session.cookieCache).toEqual({
      enabled: true,
      maxAge: 300,
    });
  });

  it("enables OAuth token encryption", async () => {
    const config = await loadAuthConfig();
    expect(config.account.encryptOAuthTokens).toBe(true);
  });
});

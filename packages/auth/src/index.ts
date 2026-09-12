import { createDb } from "@trespass/db";
import {
  account,
  session as sessionTable,
  user,
  verification,
} from "@trespass/db/schema/auth";
import { env } from "@trespass/env/server";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

const RATE_LIMIT_WINDOW_SECONDS = 60;
const RATE_LIMIT_MAX_REQUESTS = 60;

/** Credential endpoints are brute-forceable — they get a tighter budget. */
const CREDENTIAL_WINDOW_SECONDS = 60;
const CREDENTIAL_MAX_ATTEMPTS = 5;

const credentialRule = {
  window: CREDENTIAL_WINDOW_SECONDS,
  max: CREDENTIAL_MAX_ATTEMPTS,
};

export function createAuth() {
  const db = createDb();

  return betterAuth({
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user, session: sessionTable, account, verification },
    }),
    trustedOrigins: [env.CORS_ORIGIN],
    emailAndPassword: {
      enabled: true,
    },
    // `enabled` defaults to production-only, keeping dev/test unthrottled.
    // In-memory storage: limits are per instance, not cluster-wide.
    rateLimit: {
      window: RATE_LIMIT_WINDOW_SECONDS,
      max: RATE_LIMIT_MAX_REQUESTS,
      storage: "memory",
      customRules: {
        "/sign-in/email": credentialRule,
        "/sign-up/email": credentialRule,
        "/forget-password": credentialRule,
        "/reset-password": credentialRule,
        "/change-password": credentialRule,
      },
    },
    socialProviders: {
      github: {
        clientId: env.GITHUB_CLIENT_ID,
        clientSecret: env.GITHUB_CLIENT_SECRET,
      },
    },
    user: {
      additionalFields: {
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
      },
    },
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    advanced: {
      defaultCookieAttributes: {
        sameSite: "lax",
        secure: true,
        httpOnly: true,
      },
    },
    session: {
      cookieCache: {
        enabled: true,
        maxAge: 60 * 5,
      },
    },
    // AES-256-GCM, keyed from BETTER_AUTH_SECRET.
    account: {
      encryptOAuthTokens: true,
    },
  });
}

export const auth = createAuth();

export type Auth = typeof auth;
export type Session = typeof auth.$Infer.Session;

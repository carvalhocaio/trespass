import { createCrypto } from "@trespass/crypto";
import { createDb } from "@trespass/db";
import { userSecret } from "@trespass/db/schema/app";
import { env } from "@trespass/env/server";
import { createOctokit } from "@trespass/github";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { nanoid } from "nanoid";
import { z } from "zod";

import { getGitHubOAuthToken } from "../lib/github-token";
import { toRedactedMessage } from "../lib/redact";
import {
  SAFE_MODEL_PATTERN,
  testLlmConfig,
} from "../services/scanner/llm-reviewer";
import type { AppEnv } from "../types";

const crypto = createCrypto(env.SECRET_ENCRYPTION_KEY);

const secretsUpdateSchema = z.object({
  githubPat: z.string().min(1).optional(),
  llmProvider: z.enum(["openai", "anthropic", "google"]).optional(),
  llmApiKey: z.string().min(1).optional(),
  llmModel: z
    .string()
    .min(1)
    .regex(SAFE_MODEL_PATTERN, "Invalid model identifier")
    .optional(),
});

const testSecretSchema = z.object({
  target: z.enum(["github", "llm"]),
});

const secretKindSchema = z.enum(["github", "llm"]);

export const secretsRoute = new Hono<AppEnv>()
  // GET /api/me/secrets/status — returns flags only, never plaintext
  .get("/status", async (c) => {
    const user = c.get("user");
    const db = createDb();

    const [secret] = await db
      .select()
      .from(userSecret)
      .where(eq(userSecret.userId, user.id))
      .limit(1);

    const hasGithubOAuth =
      (await getGitHubOAuthToken(user.id, c.req.raw.headers)) !== null;

    return c.json({
      hasPat: !!secret?.githubPatEnc,
      hasGithubOAuth,
      hasLlmKey: !!secret?.llmApiKeyEnc,
      llmProvider: secret?.llmProvider ?? null,
      llmModel: secret?.llmModel ?? null,
    });
  })
  // PUT /api/me/secrets — upsert encrypted credentials or model configuration
  .put("/", async (c) => {
    const user = c.get("user");
    const db = createDb();
    const body = await c.req.json().catch(() => null);
    const parsed = secretsUpdateSchema.safeParse(body);

    if (!parsed.success) {
      throw new HTTPException(400, {
        message: parsed.error.issues[0]?.message ?? "Invalid request body",
      });
    }

    const { githubPat, llmProvider, llmApiKey, llmModel } = parsed.data;

    const patch: Partial<typeof userSecret.$inferInsert> = {};
    if (githubPat !== undefined) {
      patch.githubPatEnc = crypto.encrypt(githubPat);
    }
    if (llmProvider !== undefined) {
      patch.llmProvider = llmProvider;
    }
    if (llmApiKey !== undefined) {
      patch.llmApiKeyEnc = crypto.encrypt(llmApiKey);
    }
    if (llmModel !== undefined) {
      patch.llmModel = llmModel;
    }

    if (Object.keys(patch).length === 0) {
      throw new HTTPException(400, {
        message: "Provide at least one field to update",
      });
    }

    const [existing] = await db
      .select({ id: userSecret.id })
      .from(userSecret)
      .where(eq(userSecret.userId, user.id))
      .limit(1);

    if (existing) {
      await db
        .update(userSecret)
        .set(patch)
        .where(eq(userSecret.userId, user.id));
    } else {
      await db.insert(userSecret).values({
        id: nanoid(),
        userId: user.id,
        ...patch,
      });
    }

    return c.json({ ok: true });
  })
  // DELETE /api/me/secrets/:kind — clear stored GitHub PAT or LLM configuration
  .delete("/:kind", async (c) => {
    const user = c.get("user");
    const kindParsed = secretKindSchema.safeParse(c.req.param("kind"));
    if (!kindParsed.success) {
      throw new HTTPException(400, {
        message: "Invalid credential kind — expected github or llm",
      });
    }

    const db = createDb();
    const patch =
      kindParsed.data === "github"
        ? { githubPatEnc: null }
        : { llmProvider: null, llmApiKeyEnc: null, llmModel: null };

    await db
      .update(userSecret)
      .set(patch)
      .where(eq(userSecret.userId, user.id));

    return c.json({ ok: true });
  })
  // POST /api/me/secrets/test — verify saved GitHub PAT or LLM credentials
  .post("/test", async (c) => {
    const user = c.get("user");
    const body = await c.req.json().catch(() => null);
    const parsed = testSecretSchema.safeParse(body);

    if (!parsed.success) {
      throw new HTTPException(400, {
        message: parsed.error.issues[0]?.message ?? "Invalid request body",
      });
    }

    const db = createDb();
    const [secret] = await db
      .select()
      .from(userSecret)
      .where(eq(userSecret.userId, user.id))
      .limit(1);

    if (parsed.data.target === "github") {
      if (!secret?.githubPatEnc) {
        throw new HTTPException(422, {
          message: "GitHub PAT is not configured.",
        });
      }
      try {
        const octokit = createOctokit(crypto.decrypt(secret.githubPatEnc));
        const { data } = await octokit.rest.users.getAuthenticated();
        return c.json({ ok: true, login: data.login });
      } catch (err) {
        return c.json({ ok: false, error: toRedactedMessage(err) });
      }
    }

    if (!(secret?.llmApiKeyEnc && secret.llmProvider && secret.llmModel)) {
      throw new HTTPException(422, {
        message: "LLM provider, model, and API key must be configured.",
      });
    }

    try {
      await testLlmConfig({
        provider: secret.llmProvider,
        apiKey: crypto.decrypt(secret.llmApiKeyEnc),
        model: secret.llmModel,
      });
      return c.json({
        ok: true,
        provider: secret.llmProvider,
        model: secret.llmModel,
      });
    } catch (err) {
      return c.json({ ok: false, error: toRedactedMessage(err) });
    }
  });

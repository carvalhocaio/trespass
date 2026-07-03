import { createCrypto } from "@trespass/crypto";
import { createDb } from "@trespass/db";
import { finding, repository, scan, userSecret } from "@trespass/db/schema/app";
import { env } from "@trespass/env/server";
import { and, desc, eq, gte, or } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { nanoid } from "nanoid";
import { z } from "zod";
import { runScan } from "../services/scanner/index";
import type { AppEnv } from "../types";

const crypto = createCrypto(env.SECRET_ENCRYPTION_KEY);

// Máximo de scans simultâneos por usuário (queued + running)
const MAX_CONCURRENT_SCANS = 3;
// Janela de 24h para scans com LLM
const LLM_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;
// Máximo de scans com LLM por janela de 24h por usuário
const MAX_LLM_SCANS_PER_DAY = 10;

const createScanSchema = z.object({
  repoId: z.string().min(1),
  includeLlm: z.boolean().default(true),
});

export const scansRoute = new Hono<AppEnv>()
  // GET /api/scans — list all scans for user (most recent first)
  .get("/", async (c) => {
    const user = c.get("user");
    const db = createDb();

    const scans = await db
      .select({
        id: scan.id,
        status: scan.status,
        summary: scan.summary,
        startedAt: scan.startedAt,
        finishedAt: scan.finishedAt,
        createdAt: scan.createdAt,
        repo: {
          id: repository.id,
          name: repository.name,
          fullName: repository.fullName,
        },
      })
      .from(scan)
      .leftJoin(repository, eq(scan.repoId, repository.id))
      .where(eq(scan.userId, user.id))
      .orderBy(desc(scan.createdAt))
      .limit(50);

    return c.json(scans);
  })
  // GET /api/scans/:id — full scan result with findings
  .get("/:id", async (c) => {
    const user = c.get("user");
    const scanId = c.req.param("id");
    const db = createDb();

    const [row] = await db
      .select({
        id: scan.id,
        repoId: scan.repoId,
        status: scan.status,
        progress: scan.progress,
        summary: scan.summary,
        error: scan.error,
        startedAt: scan.startedAt,
        finishedAt: scan.finishedAt,
        repo: {
          fullName: repository.fullName,
          htmlUrl: repository.htmlUrl,
        },
      })
      .from(scan)
      .leftJoin(repository, eq(scan.repoId, repository.id))
      .where(and(eq(scan.id, scanId), eq(scan.userId, user.id)))
      .limit(1);

    if (!row) {
      throw new HTTPException(404, { message: "Scan not found" });
    }

    // Recover orphaned scans: if a scan is still "running" past the
    // configured threshold, the worker died — mark it timed out.
    const STUCK_THRESHOLD_MS = env.SCAN_STUCK_THRESHOLD_MINUTES * 60 * 1000;
    if (
      row.status === "running" &&
      row.startedAt &&
      Date.now() - row.startedAt.getTime() > STUCK_THRESHOLD_MS
    ) {
      await db
        .update(scan)
        .set({
          status: "error",
          error: "Scan timed out — process was interrupted",
          finishedAt: new Date(),
        })
        .where(and(eq(scan.id, scanId), eq(scan.status, "running")));
      row.status = "error";
      row.error = "Scan timed out — process was interrupted";
      row.finishedAt = new Date();
    }

    const findings = await db
      .select()
      .from(finding)
      .where(eq(finding.scanId, scanId))
      .orderBy(finding.severity, finding.file);

    return c.json({ scan: row, findings });
  })
  // DELETE /api/scans/:id — cancel a queued or running scan
  .delete("/:id", async (c) => {
    const user = c.get("user");
    const scanId = c.req.param("id");
    const db = createDb();

    const [row] = await db
      .select({ id: scan.id, status: scan.status })
      .from(scan)
      .where(and(eq(scan.id, scanId), eq(scan.userId, user.id)))
      .limit(1);

    if (!row) {
      throw new HTTPException(404, { message: "Scan not found" });
    }

    if (row.status !== "queued" && row.status !== "running") {
      throw new HTTPException(409, {
        message: "Scan is already finished and cannot be cancelled",
      });
    }

    const [updated] = await db
      .update(scan)
      .set({
        status: "cancelled",
        error: "Scan stopped by user",
        finishedAt: new Date(),
      })
      .where(
        and(
          eq(scan.id, scanId),
          or(eq(scan.status, "queued"), eq(scan.status, "running"))
        )
      )
      .returning();

    if (!updated) {
      throw new HTTPException(409, {
        message: "Scan is already finished and cannot be cancelled",
      });
    }

    return c.json({ scan: updated });
  })
  // POST /api/scans — start a new scan (async — returns immediately)
  .post("/", async (c) => {
    const user = c.get("user");
    const body = await c.req.json().catch(() => null);
    const parsed = createScanSchema.safeParse(body);

    if (!parsed.success) {
      throw new HTTPException(400, {
        message: parsed.error.issues[0]?.message ?? "Invalid request body",
      });
    }

    const db = createDb();

    // Validate repo ownership
    const [repo] = await db
      .select()
      .from(repository)
      .where(
        and(
          eq(repository.id, parsed.data.repoId),
          eq(repository.userId, user.id)
        )
      )
      .limit(1);

    if (!repo) {
      throw new HTTPException(404, { message: "Repository not found" });
    }

    // Load secrets
    const [secret] = await db
      .select()
      .from(userSecret)
      .where(eq(userSecret.userId, user.id))
      .limit(1);

    if (!secret?.githubPatEnc) {
      throw new HTTPException(422, {
        message: "GitHub PAT not configured. Add it in Settings.",
      });
    }

    const pat = crypto.decrypt(secret.githubPatEnc);

    // Build optional LLM config — only if user opted in for this scan
    const llmConfig =
      parsed.data.includeLlm &&
      secret.llmApiKeyEnc &&
      secret.llmProvider &&
      secret.llmModel
        ? {
            provider: secret.llmProvider,
            apiKey: crypto.decrypt(secret.llmApiKeyEnc),
            model: secret.llmModel,
          }
        : null;

    // Verificar limite de scans simultâneos ativos
    const activeScans = await db
      .select({ id: scan.id })
      .from(scan)
      .where(
        and(
          eq(scan.userId, user.id),
          or(eq(scan.status, "queued"), eq(scan.status, "running"))
        )
      );

    if (activeScans.length >= MAX_CONCURRENT_SCANS) {
      throw new HTTPException(429, {
        message: `You already have ${activeScans.length} active scan(s). Wait for them to finish before starting a new one.`,
      });
    }

    // Verificar limite diário de scans com LLM quando o usuário tem LLM configurado e ativado
    if (llmConfig !== null) {
      const since = new Date(Date.now() - LLM_DAILY_WINDOW_MS);
      const recentScans = await db
        .select({ id: scan.id })
        .from(scan)
        .where(and(eq(scan.userId, user.id), gte(scan.createdAt, since)));

      if (recentScans.length >= MAX_LLM_SCANS_PER_DAY) {
        throw new HTTPException(429, {
          message: `You have reached the limit of ${MAX_LLM_SCANS_PER_DAY} LLM-enriched scans per day. Disable LLM review or try again tomorrow.`,
        });
      }
    }

    // Create the scan row
    const scanId = nanoid();
    const [newScan] = await db
      .insert(scan)
      .values({
        id: scanId,
        userId: user.id,
        repoId: repo.id,
        status: "queued",
      })
      .returning();

    // Fire-and-forget — scan runs in background until completion
    // Stuck scans are recovered in GET /:id once they exceed
    // SCAN_STUCK_THRESHOLD_MINUTES (see STUCK_THRESHOLD_MS there).
    const [owner, repoName] = repo.fullName.split("/") as [string, string];
    setImmediate(() => {
      runScan({
        scanId,
        repoId: repo.id,
        userId: user.id,
        owner,
        repoName,
        defaultBranch: repo.defaultBranch,
        pat,
        llmConfig,
      });
    });

    return c.json({ scan: newScan }, 201);
  });

import { createCrypto } from "@trespass/crypto";
import { createDb } from "@trespass/db";
import {
  finding,
  findingTriage,
  repository,
  scan,
  userSecret,
} from "@trespass/db/schema/app";
import { env } from "@trespass/env/server";
import { toSarifLog } from "@trespass/scanner/sarif";
import { and, desc, eq, lt, ne, or } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import { nanoid } from "nanoid";
import { z } from "zod";
import { resolveGitHubToken } from "../lib/github-token";
import {
  emitScanUpdate,
  isTerminalScanStatus,
  subscribeScanUpdates,
} from "../services/scanner/events";
import { enqueueScan } from "../services/scanner/queue";
import {
  enforceScanCreationQuota,
  ScanQuotaExceededError,
} from "../services/scanner/quota";
import type { AppEnv } from "../types";

export const SSE_HEARTBEAT_MS = 15_000;

const crypto = createCrypto(env.SECRET_ENCRYPTION_KEY);

const SCAN_SLUG_RE = /[^A-Za-z0-9._-]+/g;

const createScanSchema = z.object({
  repoId: z.string().min(1),
  includeLlm: z.boolean().default(true),
});

function resolveDiffStatus(
  fingerprint: string | null | undefined,
  hasDiff: boolean,
  prevFingerprints: Set<string>
): "existing" | "new" | null {
  if (!(hasDiff && fingerprint)) {
    return null;
  }
  return prevFingerprints.has(fingerprint) ? "existing" : "new";
}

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
        branch: scan.branch,
        commitSha: scan.commitSha,
        progress: scan.progress,
        summary: scan.summary,
        error: scan.error,
        startedAt: scan.startedAt,
        finishedAt: scan.finishedAt,
        createdAt: scan.createdAt,
        repo: {
          fullName: repository.fullName,
          htmlUrl: repository.htmlUrl,
          defaultBranch: repository.defaultBranch,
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

    const triages = row.repoId
      ? await db
          .select({
            fingerprint: findingTriage.fingerprint,
            status: findingTriage.status,
            note: findingTriage.note,
            updatedAt: findingTriage.updatedAt,
          })
          .from(findingTriage)
          .where(
            and(
              eq(findingTriage.userId, user.id),
              eq(findingTriage.repoId, row.repoId)
            )
          )
      : [];

    const triageByFp = new Map(
      triages.map((t) => [
        t.fingerprint,
        { status: t.status, note: t.note, updatedAt: t.updatedAt },
      ])
    );

    const prevFilters = [
      eq(scan.repoId, row.repoId),
      eq(scan.userId, user.id),
      eq(scan.status, "done"),
      ne(scan.id, scanId),
    ];
    if (row.createdAt) {
      prevFilters.push(lt(scan.createdAt, row.createdAt));
    }

    const [prevScan] =
      row.status === "done" && row.repoId
        ? await db
            .select({ id: scan.id })
            .from(scan)
            .where(and(...prevFilters))
            .orderBy(desc(scan.createdAt))
            .limit(1)
        : [];

    const prevFingerprints = new Set<string>();
    let diff: {
      fixedCount: number;
      fixedFindings: {
        category: string;
        file: string | null;
        fingerprint: string | null;
        id: string;
        line: number | null;
        severity: string;
        title: string;
      }[];
      newCount: number;
      previousScanId: string;
    } | null = null;

    if (prevScan) {
      const prevFindings = await db
        .select({
          id: finding.id,
          category: finding.category,
          severity: finding.severity,
          title: finding.title,
          file: finding.file,
          line: finding.line,
          fingerprint: finding.fingerprint,
        })
        .from(finding)
        .where(eq(finding.scanId, prevScan.id));

      for (const pf of prevFindings) {
        if (pf.fingerprint) {
          prevFingerprints.add(pf.fingerprint);
        }
      }

      const currFingerprints = new Set<string>();
      for (const cf of findings) {
        if (cf.fingerprint) {
          currFingerprints.add(cf.fingerprint);
        }
      }

      const fixedFindings = prevFindings.filter(
        (pf) => pf.fingerprint !== null && !currFingerprints.has(pf.fingerprint)
      );
      const newCount = findings.filter(
        (cf) =>
          cf.fingerprint !== null &&
          cf.fingerprint !== undefined &&
          !prevFingerprints.has(cf.fingerprint)
      ).length;

      diff = {
        previousScanId: prevScan.id,
        newCount,
        fixedCount: fixedFindings.length,
        fixedFindings,
      };
    }

    const enrichedFindings = findings.map((f) => ({
      ...f,
      triage: f.fingerprint ? (triageByFp.get(f.fingerprint) ?? null) : null,
      diffStatus: resolveDiffStatus(
        f.fingerprint,
        diff !== null,
        prevFingerprints
      ),
    }));

    return c.json({ scan: row, findings: enrichedFindings, diff });
  })
  // GET /api/scans/:id/sarif — export scan findings as SARIF 2.1.0
  .get("/:id/sarif", async (c) => {
    const user = c.get("user");
    const scanId = c.req.param("id");
    const includeSuppressed = c.req.query("includeSuppressed") === "true";
    const db = createDb();

    const [row] = await db
      .select({
        id: scan.id,
        repoId: scan.repoId,
        repoFullName: repository.fullName,
      })
      .from(scan)
      .leftJoin(repository, eq(scan.repoId, repository.id))
      .where(and(eq(scan.id, scanId), eq(scan.userId, user.id)))
      .limit(1);

    if (!row) {
      throw new HTTPException(404, { message: "Scan not found" });
    }

    const findings = await db
      .select()
      .from(finding)
      .where(eq(finding.scanId, scanId))
      .orderBy(finding.severity, finding.file);

    let exportFindings = findings;
    if (!includeSuppressed && row.repoId) {
      const triages = await db
        .select({
          fingerprint: findingTriage.fingerprint,
          status: findingTriage.status,
        })
        .from(findingTriage)
        .where(
          and(
            eq(findingTriage.userId, user.id),
            eq(findingTriage.repoId, row.repoId)
          )
        );
      const suppressed = new Set(
        triages
          .filter(
            (t) => t.status === "false_positive" || t.status === "accepted_risk"
          )
          .map((t) => t.fingerprint)
      );
      exportFindings = findings.filter(
        (f) => !(f.fingerprint && suppressed.has(f.fingerprint))
      );
    }

    const sarif = toSarifLog(exportFindings);
    const repoSlug = (row.repoFullName ?? "scan").replace(SCAN_SLUG_RE, "-");
    const safeScanId = row.id.replace(SCAN_SLUG_RE, "-");
    c.header("Content-Type", "application/sarif+json; charset=utf-8");
    c.header(
      "Content-Disposition",
      `attachment; filename="trespass-${repoSlug}-${safeScanId}.sarif"`
    );
    return c.body(JSON.stringify(sarif, null, 2));
  })
  // GET /api/scans/:id/stream — Server-Sent Events stream for live scan updates
  .get("/:id/stream", async (c) => {
    const user = c.get("user");
    const scanId = c.req.param("id");
    const db = createDb();

    const [row] = await db
      .select({
        id: scan.id,
        status: scan.status,
        commitSha: scan.commitSha,
        progress: scan.progress,
        summary: scan.summary,
        error: scan.error,
        startedAt: scan.startedAt,
        finishedAt: scan.finishedAt,
      })
      .from(scan)
      .where(and(eq(scan.id, scanId), eq(scan.userId, user.id)))
      .limit(1);

    if (!row) {
      throw new HTTPException(404, { message: "Scan not found" });
    }

    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: "snapshot",
        data: JSON.stringify({
          status: row.status,
          commitSha: row.commitSha,
          progress: row.progress ?? [],
          summary: row.summary,
          error: row.error,
          startedAt: row.startedAt ? row.startedAt.toISOString() : null,
          finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
        }),
      });

      if (isTerminalScanStatus(row.status)) {
        return;
      }

      await new Promise<void>((resolve) => {
        let settled = false;
        let heartbeat: ReturnType<typeof setInterval> | null = null;
        let unsubscribe: (() => void) | null = null;

        const finish = () => {
          if (settled) {
            return;
          }
          settled = true;
          if (heartbeat) {
            clearInterval(heartbeat);
            heartbeat = null;
          }
          unsubscribe?.();
          resolve();
        };

        unsubscribe = subscribeScanUpdates(scanId, (ev) => {
          stream
            .writeSSE({ event: "progress", data: JSON.stringify(ev) })
            .then(() => {
              if (isTerminalScanStatus(ev.status)) {
                finish();
              }
            })
            .catch(finish);
        });

        heartbeat = setInterval(() => {
          stream.writeSSE({ event: "ping", data: "{}" }).catch(finish);
        }, SSE_HEARTBEAT_MS);
        heartbeat.unref?.();

        stream.onAbort(finish);
      });
    });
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

    emitScanUpdate(scanId, {
      status: "cancelled",
      error: "Scan stopped by user",
      finishedAt: updated.finishedAt ? updated.finishedAt.toISOString() : null,
    });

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

    // Load secrets and resolve GitHub token (PAT preferred, OAuth fallback for public repos)
    const [secret] = await db
      .select()
      .from(userSecret)
      .where(eq(userSecret.userId, user.id))
      .limit(1);

    const resolved = await resolveGitHubToken(
      secret,
      user.id,
      c.req.raw.headers
    );
    if (!resolved) {
      throw new HTTPException(422, {
        message:
          "No GitHub credentials available. Sign in with GitHub or configure a PAT in Settings.",
      });
    }

    if (repo.isPrivate && resolved.source !== "pat") {
      throw new HTTPException(422, {
        message:
          "Private repositories require a GitHub PAT with repo scope. Add one in Settings.",
      });
    }

    const pat = resolved.token;

    // Build optional LLM config — only if user opted in for this scan
    const llmConfig =
      parsed.data.includeLlm &&
      secret?.llmApiKeyEnc &&
      secret.llmProvider &&
      secret.llmModel
        ? {
            provider: secret.llmProvider,
            apiKey: crypto.decrypt(secret.llmApiKeyEnc),
            model: secret.llmModel,
          }
        : null;

    // Quota checks and the insert must be atomic — see enforceScanCreationQuota.
    const scanId = nanoid();
    const newScan = await db
      .transaction(async (tx) => {
        await enforceScanCreationQuota(tx, user.id, llmConfig !== null);

        const [created] = await tx
          .insert(scan)
          .values({
            id: scanId,
            userId: user.id,
            repoId: repo.id,
            branch: repo.defaultBranch,
            status: "queued",
            includeLlm: llmConfig !== null,
          })
          .returning();

        return created;
      })
      .catch((err: unknown) => {
        if (err instanceof ScanQuotaExceededError) {
          throw new HTTPException(429, { message: err.message });
        }
        throw err;
      });

    // Enqueue onto the durable Postgres-backed worker queue
    enqueueScan(scanId, { pat, llmConfig });

    return c.json({ scan: newScan }, 201);
  });

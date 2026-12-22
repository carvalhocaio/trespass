import { createCrypto } from "@trespass/crypto";
import { createDb } from "@trespass/db";
import { repository, scan, userSecret } from "@trespass/db/schema/app";
import { env } from "@trespass/env/server";
import { and, asc, eq } from "drizzle-orm";

import { resolveGitHubToken } from "../../lib/github-token";
import { logger } from "../../lib/logger";
import { toRedactedMessage } from "../../lib/redact";
import { captureException } from "../../lib/sentry";
import { emitScanUpdate } from "./events";
import { runScan } from "./index";
import type { LlmConfig } from "./llm-reviewer";

export interface QueuedCredentials {
  llmConfig: LlmConfig | null;
  pat: string;
}

const MAX_CONCURRENT_SCANS = 2;
const crypto = createCrypto(env.SECRET_ENCRYPTION_KEY);

const pendingQueue: string[] = [];
const pendingSet = new Set<string>();
const credentialsCache = new Map<string, QueuedCredentials>();
let activeWorkers = 0;

type Db = ReturnType<typeof createDb>;

async function markQueuedScanFailed(
  db: Db,
  scanId: string,
  message: string
): Promise<void> {
  const finishedAt = new Date();
  await db
    .update(scan)
    .set({ status: "error", error: message, finishedAt })
    .where(and(eq(scan.id, scanId), eq(scan.status, "running")));
  emitScanUpdate(scanId, {
    status: "error",
    error: message,
    finishedAt: finishedAt.toISOString(),
  });
}

async function resolveScanCredentials(
  db: Db,
  claimed: { id: string; includeLlm: boolean; userId: string },
  isPrivateRepo: boolean
): Promise<QueuedCredentials | null> {
  const cached = credentialsCache.get(claimed.id);
  if (cached) {
    credentialsCache.delete(claimed.id);
    return cached;
  }

  const [secret] = await db
    .select()
    .from(userSecret)
    .where(eq(userSecret.userId, claimed.userId))
    .limit(1);

  const resolved = await resolveGitHubToken(secret, claimed.userId);
  if (!resolved || (isPrivateRepo && resolved.source !== "pat")) {
    return null;
  }

  const llmConfig =
    claimed.includeLlm &&
    secret?.llmApiKeyEnc &&
    secret.llmProvider &&
    secret.llmModel
      ? {
          provider: secret.llmProvider,
          apiKey: crypto.decrypt(secret.llmApiKeyEnc),
          model: secret.llmModel,
        }
      : null;

  return { pat: resolved.token, llmConfig };
}

async function executeQueuedScan(scanId: string): Promise<void> {
  const db = createDb();
  const [claimed] = await db
    .update(scan)
    .set({ status: "running", startedAt: new Date(), progress: [] })
    .where(and(eq(scan.id, scanId), eq(scan.status, "queued")))
    .returning({
      id: scan.id,
      repoId: scan.repoId,
      userId: scan.userId,
      includeLlm: scan.includeLlm,
    });

  if (!claimed) {
    credentialsCache.delete(scanId);
    return;
  }

  const [repo] = await db
    .select({
      id: repository.id,
      fullName: repository.fullName,
      defaultBranch: repository.defaultBranch,
      isPrivate: repository.isPrivate,
    })
    .from(repository)
    .where(eq(repository.id, claimed.repoId))
    .limit(1);

  if (!repo) {
    credentialsCache.delete(scanId);
    await markQueuedScanFailed(db, scanId, "Repository not found");
    return;
  }

  const creds = await resolveScanCredentials(db, claimed, repo.isPrivate);
  if (!creds) {
    await markQueuedScanFailed(
      db,
      scanId,
      "GitHub credentials unavailable — please re-run scan"
    );
    return;
  }

  const [owner, repoName] = repo.fullName.split("/") as [string, string];
  await runScan({
    scanId,
    repoId: repo.id,
    userId: claimed.userId,
    owner,
    repoName,
    defaultBranch: repo.defaultBranch,
    pat: creds.pat,
    llmConfig: creds.llmConfig,
  });
}

function drainQueue(): void {
  while (activeWorkers < MAX_CONCURRENT_SCANS && pendingQueue.length > 0) {
    const scanId = pendingQueue.shift();
    if (scanId) {
      pendingSet.delete(scanId);
      activeWorkers++;

      executeQueuedScan(scanId)
        .catch((err: unknown) => {
          logger.error(
            { scanId, reason: toRedactedMessage(err) },
            "queued scan worker failed"
          );
          captureException(err, {
            tags: { component: "scan-worker", scanId },
          });
        })
        .finally(() => {
          credentialsCache.delete(scanId);
          activeWorkers--;
          drainQueue();
        });
    }
  }
}

/**
 * Enqueues a persisted scan for bounded-concurrency background execution.
 */
export function enqueueScan(
  scanId: string,
  credentials?: QueuedCredentials
): void {
  if (credentials) {
    credentialsCache.set(scanId, credentials);
  }
  if (pendingSet.has(scanId)) {
    return;
  }
  pendingSet.add(scanId);
  pendingQueue.push(scanId);
  drainQueue();
}

/**
 * Recovers scans left in flight after a process restart: marks interrupted
 * `running` scans as `error` and re-enqueues any remaining `queued` scans.
 */
export async function recoverInterruptedScans(): Promise<{
  failedRunning: number;
  requeued: number;
}> {
  const db = createDb();
  const interrupted = await db
    .update(scan)
    .set({
      status: "error",
      error: "Scan interrupted by server restart",
      finishedAt: new Date(),
    })
    .where(eq(scan.status, "running"))
    .returning({ id: scan.id });

  const queued = await db
    .select({ id: scan.id })
    .from(scan)
    .where(eq(scan.status, "queued"))
    .orderBy(asc(scan.createdAt));

  for (const row of queued) {
    enqueueScan(row.id);
  }

  return { failedRunning: interrupted.length, requeued: queued.length };
}

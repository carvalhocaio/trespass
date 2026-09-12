import type { createDb } from "@trespass/db";
import { scan } from "@trespass/db/schema/app";
import { and, eq, gte, or, sql } from "drizzle-orm";

type Db = ReturnType<typeof createDb>;
export type ScanTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Máximo de scans simultâneos por usuário (queued + running). */
const MAX_CONCURRENT_SCANS = 3;
/** Janela de 24h para scans com LLM. */
const LLM_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Máximo de scans com LLM por janela de 24h por usuário. */
const MAX_LLM_SCANS_PER_DAY = 10;
/**
 * Namespace for the scan-creation advisory lock. `pg_advisory_xact_lock`'s
 * single-key overload shares one global 32-bit keyspace across the whole
 * database — any other lock taken the same way could collide with a user's
 * hashed id. The two-key overload carves out a private keyspace instead.
 */
const SCAN_CREATE_LOCK_NAMESPACE = 872_364_501;

/** Thrown when a user hits a scan-creation quota. Mapped to HTTP 429 by the route. */
export class ScanQuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScanQuotaExceededError";
  }
}

/**
 * Takes a transaction-scoped Postgres advisory lock keyed on the user, so
 * concurrent scan creations for the same user serialize. Without it the quota
 * checks below are check-then-act: two simultaneous requests can both read a
 * count under the limit and both insert, busting MAX_CONCURRENT_SCANS and the
 * (billable) MAX_LLM_SCANS_PER_DAY. Postgres releases the lock on commit or
 * rollback. Raw `sql` is required — drizzle has no advisory-lock helper — and
 * the key is always bound as a parameter, never concatenated.
 */
async function lockScanCreation(
  tx: ScanTransaction,
  userId: string
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(${SCAN_CREATE_LOCK_NAMESPACE}, hashtext(${userId}))`
  );
}

async function assertConcurrencyQuota(
  tx: ScanTransaction,
  userId: string
): Promise<void> {
  const activeScans = await tx
    .select({ id: scan.id })
    .from(scan)
    .where(
      and(
        eq(scan.userId, userId),
        or(eq(scan.status, "queued"), eq(scan.status, "running"))
      )
    );

  if (activeScans.length >= MAX_CONCURRENT_SCANS) {
    throw new ScanQuotaExceededError(
      `You already have ${activeScans.length} active scan(s). Wait for them to finish before starting a new one.`
    );
  }
}

async function assertLlmDailyQuota(
  tx: ScanTransaction,
  userId: string
): Promise<void> {
  const since = new Date(Date.now() - LLM_DAILY_WINDOW_MS);
  const recentScans = await tx
    .select({ id: scan.id })
    .from(scan)
    .where(
      and(
        eq(scan.userId, userId),
        eq(scan.includeLlm, true),
        gte(scan.createdAt, since)
      )
    );

  if (recentScans.length >= MAX_LLM_SCANS_PER_DAY) {
    throw new ScanQuotaExceededError(
      `You have reached the limit of ${MAX_LLM_SCANS_PER_DAY} LLM-enriched scans per day. Disable LLM review or try again tomorrow.`
    );
  }
}

/**
 * Enforces the scan-creation quotas atomically inside the caller's
 * transaction: takes the per-user advisory lock first, then checks
 * concurrency and (when `wantsLlm`) the daily LLM quota. Throws
 * {@link ScanQuotaExceededError} — never an HTTP-layer error — so this stays
 * usable from any caller, not just the HTTP route.
 */
export async function enforceScanCreationQuota(
  tx: ScanTransaction,
  userId: string,
  wantsLlm: boolean
): Promise<void> {
  await lockScanCreation(tx, userId);
  await assertConcurrencyQuota(tx, userId);
  if (wantsLlm) {
    await assertLlmDailyQuota(tx, userId);
  }
}

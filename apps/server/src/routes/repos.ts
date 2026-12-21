import { createDb } from "@trespass/db";
import {
  finding,
  findingTriage,
  repository,
  scan,
  userSecret,
} from "@trespass/db/schema/app";
import { createOctokit, listUserRepos } from "@trespass/github";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { nanoid } from "nanoid";
import { z } from "zod";

import { resolveGitHubToken } from "../lib/github-token";
import type { AppEnv } from "../types";

const SCAN_HISTORY_LIMIT = 20;
const RECENT_TREND_LIMIT = 10;
const TOP_RULES_LIMIT = 5;
const SUPPRESSED_TRIAGE_STATUSES = ["false_positive", "accepted_risk"] as const;

type FindingCategory = "ai" | "dependency" | "llm" | "sast" | "secret";
type FindingSeverity = "critical" | "high" | "info" | "low" | "medium";

const SEVERITY_WEIGHT: Record<FindingSeverity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

interface PostureFindingRow {
  category: FindingCategory;
  fingerprint: string | null;
  repoId: string;
  ruleId: string | null;
  severity: FindingSeverity;
  title: string;
}

interface TopRuleItem {
  category: FindingCategory;
  count: number;
  repoCount: number;
  ruleId: string;
  severity: FindingSeverity;
}

function aggregatePortfolioFindings(
  rows: PostureFindingRow[],
  suppressedByRepo: Map<string, Set<string>>
) {
  const activeFindings = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
    total: 0,
  };
  const byCategory: Record<FindingCategory, number> = {
    secret: 0,
    dependency: 0,
    sast: 0,
    ai: 0,
    llm: 0,
  };
  const ruleBuckets = new Map<
    string,
    {
      category: FindingCategory;
      count: number;
      repos: Set<string>;
      severity: FindingSeverity;
    }
  >();
  let suppressedCount = 0;

  for (const row of rows) {
    if (
      row.fingerprint &&
      suppressedByRepo.get(row.repoId)?.has(row.fingerprint)
    ) {
      suppressedCount++;
      continue;
    }
    activeFindings.total++;
    activeFindings[row.severity]++;
    byCategory[row.category]++;

    const key = row.ruleId || row.title;
    const existing = ruleBuckets.get(key);
    if (existing) {
      existing.count++;
      existing.repos.add(row.repoId);
      if (SEVERITY_WEIGHT[row.severity] > SEVERITY_WEIGHT[existing.severity]) {
        existing.severity = row.severity;
      }
    } else {
      ruleBuckets.set(key, {
        category: row.category,
        count: 1,
        repos: new Set([row.repoId]),
        severity: row.severity,
      });
    }
  }

  const topRules: TopRuleItem[] = [...ruleBuckets.entries()]
    .map(([ruleId, meta]) => ({
      ruleId,
      category: meta.category,
      severity: meta.severity,
      count: meta.count,
      repoCount: meta.repos.size,
    }))
    .sort((a, b) => {
      if (b.count !== a.count) {
        return b.count - a.count;
      }
      const sevDiff = SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity];
      if (sevDiff !== 0) {
        return sevDiff;
      }
      return a.ruleId.localeCompare(b.ruleId);
    })
    .slice(0, TOP_RULES_LIMIT);

  return { activeFindings, suppressedCount, byCategory, topRules };
}

const triageBodySchema = z.object({
  fingerprint: z.string().min(1).max(64),
  status: z.enum(["open", "false_positive", "acknowledged", "accepted_risk"]),
  note: z.string().max(500).optional().nullable(),
});

interface ScanSummaryShape {
  critical: number;
  filesScanned: number;
  high: number;
  info: number;
  llmEnriched: boolean;
  low: number;
  medium: number;
  suppressedCount?: number;
  total: number;
}

function adjustSummaryForSuppressed(
  summary: ScanSummaryShape,
  suppressedFindings: {
    severity: "critical" | "high" | "info" | "low" | "medium";
  }[]
): ScanSummaryShape {
  if (suppressedFindings.length === 0) {
    return summary;
  }
  const counts = {
    critical: summary.critical ?? 0,
    high: summary.high ?? 0,
    medium: summary.medium ?? 0,
    low: summary.low ?? 0,
    info: summary.info ?? 0,
  };
  for (const f of suppressedFindings) {
    counts[f.severity] = Math.max(0, counts[f.severity] - 1);
  }
  const total =
    counts.critical + counts.high + counts.medium + counts.low + counts.info;
  return {
    ...summary,
    ...counts,
    total,
    suppressedCount: suppressedFindings.length,
  };
}

export const reposRoute = new Hono<AppEnv>()
  // GET /api/repos — list repos synced to DB, each with its latest scan
  .get("/", async (c) => {
    const user = c.get("user");
    const db = createDb();

    const repos = await db
      .select()
      .from(repository)
      .where(eq(repository.userId, user.id))
      .orderBy(
        sql`${repository.pushedAt} desc nulls last`,
        asc(repository.fullName)
      );

    if (repos.length === 0) {
      return c.json([]);
    }

    const repoIds = repos.map((r) => r.id);
    const latestScans = await db
      .selectDistinctOn([scan.repoId], {
        id: scan.id,
        repoId: scan.repoId,
        status: scan.status,
        summary: scan.summary,
        finishedAt: scan.finishedAt,
      })
      .from(scan)
      .where(and(eq(scan.userId, user.id), inArray(scan.repoId, repoIds)))
      .orderBy(scan.repoId, desc(scan.createdAt));

    const latestScanByRepo = new Map(latestScans.map((s) => [s.repoId, s]));

    // Subtract findings marked false_positive / accepted_risk so dashboard posture
    // reflects active risks without rewriting historical scan summaries.
    const suppressedByScan = new Map<
      string,
      { severity: "critical" | "high" | "info" | "low" | "medium" }[]
    >();
    const doneWithFindings = latestScans.filter(
      (s) => s.status === "done" && (s.summary?.total ?? 0) > 0
    );

    if (doneWithFindings.length > 0) {
      const doneRepoIds = doneWithFindings.map((s) => s.repoId);
      const triages = await db
        .select({
          repoId: findingTriage.repoId,
          fingerprint: findingTriage.fingerprint,
        })
        .from(findingTriage)
        .where(
          and(
            eq(findingTriage.userId, user.id),
            inArray(findingTriage.repoId, doneRepoIds),
            inArray(findingTriage.status, [...SUPPRESSED_TRIAGE_STATUSES])
          )
        );

      if (triages.length > 0) {
        const suppressedSetByRepo = new Map<string, Set<string>>();
        for (const t of triages) {
          const set = suppressedSetByRepo.get(t.repoId) ?? new Set<string>();
          set.add(t.fingerprint);
          suppressedSetByRepo.set(t.repoId, set);
        }
        const scanIds = doneWithFindings.map((s) => s.id);
        const fps = [...new Set(triages.map((t) => t.fingerprint))];
        const matchedFindings = await db
          .select({
            scanId: finding.scanId,
            repoId: finding.repoId,
            fingerprint: finding.fingerprint,
            severity: finding.severity,
          })
          .from(finding)
          .where(
            and(
              inArray(finding.scanId, scanIds),
              inArray(finding.fingerprint, fps)
            )
          );

        for (const f of matchedFindings) {
          if (
            f.fingerprint &&
            suppressedSetByRepo.get(f.repoId)?.has(f.fingerprint)
          ) {
            const list = suppressedByScan.get(f.scanId) ?? [];
            list.push({ severity: f.severity });
            suppressedByScan.set(f.scanId, list);
          }
        }
      }
    }

    const result = repos.map((r) => {
      const lastScan = latestScanByRepo.get(r.id);
      if (!lastScan) {
        return { ...r, lastScan: null };
      }
      const suppressed = suppressedByScan.get(lastScan.id) ?? [];
      const summary =
        lastScan.summary && suppressed.length > 0
          ? adjustSummaryForSuppressed(
              lastScan.summary as ScanSummaryShape,
              suppressed
            )
          : lastScan.summary;
      return {
        ...r,
        lastScan: {
          id: lastScan.id,
          status: lastScan.status,
          summary,
          finishedAt: lastScan.finishedAt,
        },
      };
    });

    return c.json(result);
  })
  // GET /api/repos/posture — aggregated portfolio telemetry across latest scans
  .get("/posture", async (c) => {
    const user = c.get("user");
    const db = createDb();

    const latestDoneScans = await db
      .selectDistinctOn([scan.repoId], {
        id: scan.id,
        repoId: scan.repoId,
      })
      .from(scan)
      .where(and(eq(scan.userId, user.id), eq(scan.status, "done")))
      .orderBy(scan.repoId, desc(scan.createdAt));

    if (latestDoneScans.length === 0) {
      return c.json({
        activeFindings: {
          critical: 0,
          high: 0,
          medium: 0,
          low: 0,
          info: 0,
          total: 0,
        },
        suppressedCount: 0,
        byCategory: { secret: 0, dependency: 0, sast: 0, ai: 0, llm: 0 },
        topRules: [],
        recentTrend: [],
      });
    }

    const scanIds = latestDoneScans.map((s) => s.id);
    const repoIds = latestDoneScans.map((s) => s.repoId);

    const [rows, triages, recentScans] = await Promise.all([
      db
        .select({
          repoId: finding.repoId,
          category: finding.category,
          severity: finding.severity,
          ruleId: finding.ruleId,
          title: finding.title,
          fingerprint: finding.fingerprint,
        })
        .from(finding)
        .where(
          and(eq(finding.userId, user.id), inArray(finding.scanId, scanIds))
        ),
      db
        .select({
          repoId: findingTriage.repoId,
          fingerprint: findingTriage.fingerprint,
        })
        .from(findingTriage)
        .where(
          and(
            eq(findingTriage.userId, user.id),
            inArray(findingTriage.repoId, repoIds),
            inArray(findingTriage.status, [...SUPPRESSED_TRIAGE_STATUSES])
          )
        ),
      db
        .select({
          scanId: scan.id,
          repoFullName: repository.fullName,
          finishedAt: scan.finishedAt,
          summary: scan.summary,
        })
        .from(scan)
        .leftJoin(repository, eq(scan.repoId, repository.id))
        .where(and(eq(scan.userId, user.id), eq(scan.status, "done")))
        .orderBy(desc(scan.finishedAt))
        .limit(RECENT_TREND_LIMIT),
    ]);

    const suppressedByRepo = new Map<string, Set<string>>();
    for (const t of triages) {
      const set = suppressedByRepo.get(t.repoId) ?? new Set<string>();
      set.add(t.fingerprint);
      suppressedByRepo.set(t.repoId, set);
    }

    const aggregated = aggregatePortfolioFindings(rows, suppressedByRepo);
    const recentTrend = recentScans.reverse().map((r) => ({
      scanId: r.scanId,
      repoFullName: r.repoFullName ?? "unknown",
      finishedAt: r.finishedAt,
      total: r.summary?.total ?? 0,
      critical: r.summary?.critical ?? 0,
      high: r.summary?.high ?? 0,
    }));

    return c.json({ ...aggregated, recentTrend });
  })
  // GET /api/repos/:id/scans — scan history for one repository
  .get("/:id/scans", async (c) => {
    const user = c.get("user");
    const repoId = c.req.param("id");
    const db = createDb();

    const [ownedRepo] = await db
      .select({ id: repository.id })
      .from(repository)
      .where(and(eq(repository.id, repoId), eq(repository.userId, user.id)))
      .limit(1);

    if (!ownedRepo) {
      throw new HTTPException(404, { message: "Repository not found" });
    }

    const scans = await db
      .select({
        id: scan.id,
        status: scan.status,
        includeLlm: scan.includeLlm,
        branch: scan.branch,
        commitSha: scan.commitSha,
        summary: scan.summary,
        error: scan.error,
        startedAt: scan.startedAt,
        finishedAt: scan.finishedAt,
        createdAt: scan.createdAt,
      })
      .from(scan)
      .where(and(eq(scan.repoId, repoId), eq(scan.userId, user.id)))
      .orderBy(desc(scan.createdAt))
      .limit(SCAN_HISTORY_LIMIT);

    return c.json(scans);
  })
  // PUT /api/repos/:id/triage — persist or clear triage status for a fingerprint
  .put("/:id/triage", async (c) => {
    const user = c.get("user");
    const repoId = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    const parsed = triageBodySchema.safeParse(body);

    if (!parsed.success) {
      throw new HTTPException(400, {
        message: parsed.error.issues[0]?.message ?? "Invalid triage payload",
      });
    }

    const db = createDb();
    const [ownedRepo] = await db
      .select({ id: repository.id })
      .from(repository)
      .where(and(eq(repository.id, repoId), eq(repository.userId, user.id)))
      .limit(1);

    if (!ownedRepo) {
      throw new HTTPException(404, { message: "Repository not found" });
    }

    const { fingerprint, status, note } = parsed.data;
    if (status === "open") {
      await db
        .delete(findingTriage)
        .where(
          and(
            eq(findingTriage.userId, user.id),
            eq(findingTriage.repoId, repoId),
            eq(findingTriage.fingerprint, fingerprint)
          )
        );
      return c.json({ ok: true, triage: null });
    }

    const cleanNote = note?.trim() ? note.trim() : null;
    await db
      .insert(findingTriage)
      .values({
        id: nanoid(),
        userId: user.id,
        repoId,
        fingerprint,
        status,
        note: cleanNote,
      })
      .onConflictDoUpdate({
        target: [
          findingTriage.userId,
          findingTriage.repoId,
          findingTriage.fingerprint,
        ],
        set: {
          status,
          note: cleanNote,
          updatedAt: new Date(),
        },
      });

    return c.json({
      ok: true,
      triage: { fingerprint, status, note: cleanNote },
    });
  })
  // POST /api/repos/sync — fetch repos from GitHub and upsert to DB
  .post("/sync", async (c) => {
    const user = c.get("user");
    const db = createDb();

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

    const octokit = createOctokit(resolved.token);
    const githubRepos = await listUserRepos(octokit, {
      visibility: resolved.source === "oauth" ? "public" : "all",
    });

    if (githubRepos.length === 0) {
      return c.json({ synced: 0, mode: resolved.source });
    }

    await db
      .insert(repository)
      .values(
        githubRepos.map((r) => ({
          id: nanoid(),
          userId: user.id,
          githubId: r.githubId,
          name: r.name,
          fullName: r.fullName,
          description: r.description,
          isPrivate: r.isPrivate,
          defaultBranch: r.defaultBranch,
          language: r.language,
          htmlUrl: r.htmlUrl,
          pushedAt: r.pushedAt ? new Date(r.pushedAt) : null,
          githubUpdatedAt: r.updatedAt ? new Date(r.updatedAt) : null,
        }))
      )
      .onConflictDoUpdate({
        target: [repository.userId, repository.githubId],
        set: {
          name: sql`excluded.name`,
          fullName: sql`excluded.full_name`,
          description: sql`excluded.description`,
          isPrivate: sql`excluded.is_private`,
          defaultBranch: sql`excluded.default_branch`,
          language: sql`excluded.language`,
          htmlUrl: sql`excluded.html_url`,
          pushedAt: sql`excluded.pushed_at`,
          githubUpdatedAt: sql`excluded.github_updated_at`,
          updatedAt: new Date(),
        },
      });

    return c.json({ synced: githubRepos.length, mode: resolved.source });
  });

import { createDb } from "@trespass/db";
import { repository, scan, userSecret } from "@trespass/db/schema/app";
import { createOctokit, listUserRepos } from "@trespass/github";
import { and, desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { nanoid } from "nanoid";

import { resolveGitHubToken } from "../lib/github-token";
import type { AppEnv } from "../types";

const SCAN_HISTORY_LIMIT = 20;

export const reposRoute = new Hono<AppEnv>()
  // GET /api/repos — list repos synced to DB, each with its latest scan
  .get("/", async (c) => {
    const user = c.get("user");
    const db = createDb();

    const repos = await db
      .select()
      .from(repository)
      .where(eq(repository.userId, user.id))
      .orderBy(desc(repository.updatedAt));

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

    const result = repos.map((r) => {
      const lastScan = latestScanByRepo.get(r.id);
      return {
        ...r,
        lastScan: lastScan
          ? {
              id: lastScan.id,
              status: lastScan.status,
              summary: lastScan.summary,
              finishedAt: lastScan.finishedAt,
            }
          : null,
      };
    });

    return c.json(result);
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
        }))
      )
      .onConflictDoUpdate({
        target: [repository.userId, repository.githubId],
        set: {
          name: repository.name,
          fullName: repository.fullName,
          description: repository.description,
          isPrivate: repository.isPrivate,
          defaultBranch: repository.defaultBranch,
          language: repository.language,
          htmlUrl: repository.htmlUrl,
          updatedAt: new Date(),
        },
      });

    return c.json({ synced: githubRepos.length, mode: resolved.source });
  });

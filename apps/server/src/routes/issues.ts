import { createDb } from "@trespass/db";
import { repository, userSecret } from "@trespass/db/schema/app";
import {
  checkForDuplicateIssue,
  createOctokit,
  GitHubApiError,
} from "@trespass/github";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { resolveGitHubToken } from "../lib/github-token";
import type { AppEnv } from "../types";

const GITHUB_STATUS_UNAUTHORIZED = 401;
const GITHUB_STATUS_FORBIDDEN = 403;

/**
 * Turns a credential or permission failure into the matching 4xx so the user
 * knows what to fix. The upstream message is never forwarded — it can carry
 * the token that produced it. Any other GitHub failure is an upstream outage
 * and is re-thrown for the app-wide handler, which reports it and answers a
 * generic 500 (its policy: no 5xx detail leaves the server).
 */
function rethrowAsHttpException(err: GitHubApiError): never {
  if (err.status === GITHUB_STATUS_UNAUTHORIZED) {
    throw new HTTPException(GITHUB_STATUS_UNAUTHORIZED, {
      message: "GitHub rejected the configured PAT. Update it in Settings.",
    });
  }
  if (err.status === GITHUB_STATUS_FORBIDDEN) {
    throw new HTTPException(GITHUB_STATUS_FORBIDDEN, {
      message: "GitHub denied access to this repository or rate-limited it.",
    });
  }
  throw err;
}

export const issuesRoute = new Hono<AppEnv>().get(
  "/:owner/:repo/issues/check",
  async (c) => {
    const user = c.get("user");
    const owner = c.req.param("owner");
    const repo = c.req.param("repo");
    const title = c.req.query("title");

    if (!title) {
      throw new HTTPException(400, {
        message: "Missing required query param: title",
      });
    }

    const db = createDb();

    // The user's credentials may only be pointed at repos they have synced —
    // an arbitrary owner/repo from the URL would turn this into a proxy.
    const [ownedRepo] = await db
      .select({ id: repository.id, isPrivate: repository.isPrivate })
      .from(repository)
      .where(
        and(
          eq(repository.fullName, `${owner}/${repo}`),
          eq(repository.userId, user.id)
        )
      )
      .limit(1);

    if (!ownedRepo) {
      throw new HTTPException(404, { message: "Repository not found" });
    }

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
    if (!resolved || (ownedRepo.isPrivate && resolved.source !== "pat")) {
      return c.json({
        duplicate: false,
        isOpen: null,
        issueNumber: null,
        issueUrl: null,
      });
    }

    const octokit = createOctokit(resolved.token);

    try {
      const result = await checkForDuplicateIssue(octokit, owner, repo, title);
      return c.json(result);
    } catch (err) {
      if (err instanceof GitHubApiError) {
        rethrowAsHttpException(err);
      }
      throw err;
    }
  }
);

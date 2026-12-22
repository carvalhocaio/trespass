import { serve } from "@hono/node-server";
import { auth } from "@trespass/auth";
import { createDb } from "@trespass/db";
import { env } from "@trespass/env/server";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { logger as honoLogger } from "hono/logger";

import { logger } from "./lib/logger";
import {
  captureException,
  captureMessage,
  flushSentry,
  initSentry,
} from "./lib/sentry";
import { requireAuth } from "./middleware/auth";
import { issuesRoute } from "./routes/issues";
import { reposRoute } from "./routes/repos";
import { scansRoute } from "./routes/scans";
import { secretsRoute } from "./routes/secrets";
import { recoverInterruptedScans } from "./services/scanner/queue";
import type { AppEnv } from "./types";

// Grace period for Sentry to flush buffered events before a crash exit.
const SENTRY_FLUSH_TIMEOUT_MS = 2000;

initSentry();

export function createApp(options?: { recoverScans?: boolean }) {
  if (options?.recoverScans) {
    recoverInterruptedScans().catch((err: unknown) => {
      logger.error({ err }, "scan recovery failed");
      captureException(err, { tags: { component: "scan-recovery" } });
    });
  }

  const app = new Hono();

  app.use(honoLogger());
  app.use(
    "/*",
    cors({
      origin: env.CORS_ORIGIN,
      allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization"],
      credentials: true,
    })
  );

  // Auth handler (Better-Auth handles its own session)
  app.on(["POST", "GET"], "/api/auth/*", (c) => auth.handler(c.req.raw));

  // Protected API routes — all require a valid session
  const api = new Hono<AppEnv>().use("/*", requireAuth);

  api.route("/me/secrets", secretsRoute);
  api.route("/repos", reposRoute);
  api.route("/scans", scansRoute);
  api.route("/github", issuesRoute);

  app.route("/api", api);

  app.get("/", (c) => c.text("OK"));
  app.get("/health", (c) => c.json({ ok: true }));

  app.get("/ready", async (c) => {
    try {
      const db = createDb();
      await db.execute(sql`select 1`);
      return c.json({ ok: true });
    } catch (err) {
      logger.error({ err }, "ready check failed");
      captureException(err, { tags: { component: "healthcheck" } });
      return c.json({ ok: false }, 503);
    }
  });

  // Safety net for genuinely unexpected bugs. Per-route mapping keeps
  // HTTPException inside routes/; this only reports what slips through.
  app.onError((err, c) => {
    if (err instanceof HTTPException && err.status < 500) {
      return err.getResponse();
    }
    logger.error({ err }, "unhandled error");
    captureException(err);
    return c.json({ error: "Internal Server Error" }, 500);
  });

  return app;
}

process.on("unhandledRejection", (reason) => {
  logger.error({ reason }, "unhandledRejection");
  if (reason instanceof Error) {
    captureException(reason);
  } else {
    captureMessage(String(reason));
  }
});

process.on("uncaughtException", async (err) => {
  logger.fatal({ err }, "uncaughtException");
  captureException(err);
  // Flush before exit — Sentry delivery is async and would otherwise be lost.
  await flushSentry(SENTRY_FLUSH_TIMEOUT_MS);
  process.exit(1);
});

if (process.env.SERVER_STANDALONE === "true") {
  const app = createApp({ recoverScans: true });
  const port = Number(process.env.PORT ?? 3000);
  serve({ fetch: app.fetch, port }, (info) => {
    process.stdout.write(`Server running on http://localhost:${info.port}\n`);
  });
}

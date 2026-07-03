import { HTTPException } from "hono/http-exception";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_ENV } from "../helpers/env-mock";

const authHandler = vi.hoisted(() => vi.fn());
const getSession = vi.hoisted(() => vi.fn());

vi.mock("@trespass/auth", () => ({
  auth: { handler: authHandler, api: { getSession } },
}));

vi.mock("@trespass/env/server", () => ({ env: TEST_ENV }));

vi.mock("@trespass/db", () => ({
  createDb: vi.fn(() => ({ execute: vi.fn(), select: vi.fn() })),
}));

const loggerSpies = vi.hoisted(() => ({ error: vi.fn(), fatal: vi.fn() }));

vi.mock("@server/lib/logger", () => ({
  logger: { error: loggerSpies.error, fatal: loggerSpies.fatal },
}));

const sentrySpies = vi.hoisted(() => ({
  initSentry: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  flushSentry: vi.fn(() => Promise.resolve(true)),
}));

vi.mock("@server/lib/sentry", () => sentrySpies);

describe("functional: app.onError", () => {
  let app: Awaited<ReturnType<typeof import("@server/index").createApp>>;

  beforeEach(async () => {
    vi.clearAllMocks();
    const { createApp } = await import("@server/index");
    app = createApp();
  });

  it("returns a generic 500 and captures an unexpected error", async () => {
    authHandler.mockImplementationOnce(() => {
      throw new Error("boom");
    });

    const res = await app.request("/api/auth/session");

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal Server Error" });
    expect(sentrySpies.captureException).toHaveBeenCalledTimes(1);
    expect(loggerSpies.error).toHaveBeenCalled();
  });

  it("returns a generic 500 and captures a 5xx HTTPException", async () => {
    authHandler.mockImplementationOnce(() => {
      throw new HTTPException(503, { message: "database is down" });
    });

    const res = await app.request("/api/auth/session");

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal Server Error" });
    expect(sentrySpies.captureException).toHaveBeenCalledTimes(1);
  });

  it("preserves a 4xx HTTPException status without capturing", async () => {
    getSession.mockResolvedValueOnce(null);

    const res = await app.request("/api/repos");

    expect(res.status).toBe(401);
    expect(sentrySpies.captureException).not.toHaveBeenCalled();
  });
});

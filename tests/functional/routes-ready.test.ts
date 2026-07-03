import { beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_ENV } from "../helpers/env-mock";

vi.mock("@trespass/auth", () => ({
  auth: { handler: vi.fn(), api: { getSession: vi.fn() } },
}));

vi.mock("@trespass/env/server", () => ({ env: TEST_ENV }));

const executeSpy = vi.hoisted(() => vi.fn());

vi.mock("@trespass/db", () => ({
  createDb: vi.fn(() => ({ execute: executeSpy })),
}));

const loggerSpies = vi.hoisted(() => ({
  error: vi.fn(),
  fatal: vi.fn(),
}));

vi.mock("@server/lib/logger", () => ({
  logger: { error: loggerSpies.error, fatal: loggerSpies.fatal },
}));

describe("functional: GET /ready", () => {
  let app: Awaited<ReturnType<typeof import("@server/index").createApp>>;

  beforeEach(async () => {
    vi.clearAllMocks();
    const { createApp } = await import("@server/index");
    app = createApp();
  });

  it("returns 200 with { ok: true } when the database responds", async () => {
    executeSpy.mockResolvedValueOnce([{ "?column?": 1 }]);

    const res = await app.request("/ready");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(loggerSpies.error).not.toHaveBeenCalled();
  });

  it("returns 503 with { ok: false } and logs when the database fails", async () => {
    const err = new Error("ECONNREFUSED");
    executeSpy.mockRejectedValueOnce(err);

    const res = await app.request("/ready");

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
    expect(loggerSpies.error).toHaveBeenCalledWith(
      { err },
      "ready check failed"
    );
  });
});

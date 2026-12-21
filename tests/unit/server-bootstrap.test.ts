import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_ENV } from "../helpers/env-mock";

vi.mock("@trespass/auth", () => ({
  auth: { handler: vi.fn(), api: { getSession: vi.fn() } },
}));

vi.mock("@trespass/env/server", () => ({ env: TEST_ENV }));

const loggerSpies = vi.hoisted(() => ({
  error: vi.fn(),
  fatal: vi.fn(),
}));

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

const serveSpy = vi.hoisted(() => vi.fn());

vi.mock("@hono/node-server", () => ({ serve: serveSpy }));

const recoverSpies = vi.hoisted(() => ({
  recoverInterruptedScans: vi.fn().mockResolvedValue({
    failedRunning: 0,
    requeued: 0,
  }),
}));

vi.mock("@server/services/scanner/queue", () => ({
  enqueueScan: vi.fn(),
  recoverInterruptedScans: recoverSpies.recoverInterruptedScans,
}));

type ProcessHandler = (...args: unknown[]) => void;

function captureProcessOn() {
  const handlers = new Map<string, ProcessHandler>();
  const onSpy = vi
    .spyOn(process, "on")
    .mockImplementation((event: string, handler: ProcessHandler) => {
      handlers.set(event, handler);
      return process;
    });
  return { handlers, onSpy };
}

describe("server bootstrap", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    delete process.env.SERVER_STANDALONE;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("initializes Sentry once at module load", async () => {
    captureProcessOn();
    await import("@server/index");

    expect(sentrySpies.initSentry).toHaveBeenCalledTimes(1);
  });

  it("registers an unhandledRejection handler that logs the reason", async () => {
    const { handlers } = captureProcessOn();
    await import("@server/index");

    const handler = handlers.get("unhandledRejection");
    expect(handler).toBeDefined();

    handler?.("boom");

    expect(loggerSpies.error).toHaveBeenCalledWith(
      { reason: "boom" },
      "unhandledRejection"
    );
    expect(sentrySpies.captureMessage).toHaveBeenCalledWith("boom");
    expect(sentrySpies.captureException).not.toHaveBeenCalled();
  });

  it("captures an Error rejection reason as an exception", async () => {
    const { handlers } = captureProcessOn();
    await import("@server/index");

    const handler = handlers.get("unhandledRejection");
    const reason = new Error("rejected");
    handler?.(reason);

    expect(sentrySpies.captureException).toHaveBeenCalledWith(reason);
    expect(sentrySpies.captureMessage).not.toHaveBeenCalled();
  });

  it("registers an uncaughtException handler that captures, flushes, and exits", async () => {
    const { handlers } = captureProcessOn();
    const exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as never);
    await import("@server/index");

    const handler = handlers.get("uncaughtException");
    expect(handler).toBeDefined();

    const err = new Error("fatal crash");
    await handler?.(err);

    expect(loggerSpies.fatal).toHaveBeenCalledWith(
      { err },
      "uncaughtException"
    );
    expect(sentrySpies.captureException).toHaveBeenCalledWith(err);
    expect(sentrySpies.flushSentry).toHaveBeenCalledWith(2000);
    expect(exitSpy).toHaveBeenCalledWith(1);

    exitSpy.mockRestore();
  });

  it("does not start a standalone server when SERVER_STANDALONE is unset", async () => {
    captureProcessOn();
    await import("@server/index");

    expect(serveSpy).not.toHaveBeenCalled();
  });

  it("starts a standalone server on the configured port when SERVER_STANDALONE=true", async () => {
    captureProcessOn();
    process.env.SERVER_STANDALONE = "true";
    process.env.PORT = "4123";
    const writeSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    serveSpy.mockImplementation(
      (_options: unknown, onListen: (info: { port: number }) => void) => {
        onListen({ port: 4123 });
      }
    );

    await import("@server/index");

    expect(serveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ port: 4123 }),
      expect.any(Function)
    );
    expect(writeSpy).toHaveBeenCalledWith(
      "Server running on http://localhost:4123\n"
    );

    writeSpy.mockRestore();
  });

  it("defaults the standalone port to 3000 when PORT is unset", async () => {
    captureProcessOn();
    process.env.SERVER_STANDALONE = "true";
    delete process.env.PORT;
    serveSpy.mockImplementation(() => undefined);

    await import("@server/index");

    expect(serveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ port: 3000 }),
      expect.any(Function)
    );
  });

  it("logs an error when startup scan recovery rejects", async () => {
    captureProcessOn();
    const boom = new Error("recovery failed");
    recoverSpies.recoverInterruptedScans.mockRejectedValueOnce(boom);

    const { createApp } = await import("@server/index");
    createApp({ recoverScans: true });
    await new Promise((resolve) => setImmediate(resolve));

    expect(recoverSpies.recoverInterruptedScans).toHaveBeenCalledTimes(1);
    expect(loggerSpies.error).toHaveBeenCalledWith(
      { err: boom },
      "scan recovery failed"
    );
  });
});

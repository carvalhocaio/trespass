import type { ErrorEvent } from "@sentry/node";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sentryMock = vi.hoisted(() => ({
  init: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  flush: vi.fn(() => Promise.resolve(true)),
}));

vi.mock("@sentry/node", () => sentryMock);

const envMock = vi.hoisted(() => ({
  env: {
    SENTRY_DSN: undefined as string | undefined,
    NODE_ENV: "production" as const,
  },
}));

vi.mock("@trespass/env/server", () => envMock);

const DSN = "https://key@o1.ingest.sentry.io/1";
const RELEASE_RE = /^trespass@/;

function loadSentry(dsn?: string) {
  envMock.env.SENTRY_DSN = dsn;
  vi.resetModules();
  return import("@server/lib/sentry");
}

describe("lib/sentry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("no-ops and returns false when SENTRY_DSN is undefined", async () => {
    const { initSentry } = await loadSentry(undefined);

    expect(initSentry()).toBe(false);
    expect(sentryMock.init).not.toHaveBeenCalled();
  });

  it("initializes once with error-only, no-PII options when DSN is set", async () => {
    const { initSentry } = await loadSentry(DSN);

    expect(initSentry()).toBe(true);
    expect(initSentry()).toBe(true);
    expect(sentryMock.init).toHaveBeenCalledTimes(1);
    expect(sentryMock.init).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: DSN,
        environment: "production",
        release: expect.stringMatching(RELEASE_RE),
        tracesSampleRate: 0,
        sendDefaultPii: false,
        beforeSend: expect.any(Function),
      })
    );
  });

  it("redacts sensitive headers and drops cookies/body in beforeSend", async () => {
    const { initSentry } = await loadSentry(DSN);
    initSentry();

    const [options] = sentryMock.init.mock.calls[0];
    const event = {
      request: {
        headers: {
          Authorization: "token abc",
          Cookie: "session=secret",
          "X-Trace-Id": "safe",
        },
        cookies: { session: "secret" },
        data: { githubPat: "ghp_secret" },
      },
    } as unknown as ErrorEvent;

    const sanitized = options.beforeSend(event, {}) as ErrorEvent;

    expect(sanitized.request?.headers).toEqual({
      Authorization: "[redacted]",
      Cookie: "[redacted]",
      "X-Trace-Id": "safe",
    });
    expect(sanitized.request?.cookies).toBeUndefined();
    expect(sanitized.request?.data).toBeUndefined();
  });

  it("returns events without a request untouched", async () => {
    const { sanitizeEvent } = await loadSentry(DSN);

    const event = { message: "boom" } as ErrorEvent;
    expect(sanitizeEvent(event)).toBe(event);
  });

  it("drops cookies/body even when no headers are present", async () => {
    const { sanitizeEvent } = await loadSentry(DSN);

    const event = {
      request: { cookies: { a: "1" }, data: "body" },
    } as unknown as ErrorEvent;
    const sanitized = sanitizeEvent(event);

    expect(sanitized.request?.headers).toBeUndefined();
    expect(sanitized.request?.cookies).toBeUndefined();
    expect(sanitized.request?.data).toBeUndefined();
  });

  it("redacts secret-shaped values from exception messages", async () => {
    const { sanitizeEvent } = await loadSentry(DSN);

    const event = {
      exception: {
        values: [
          {
            value: `decrypt failed for ghp_${"a".repeat(36)}`,
          },
        ],
      },
    } as unknown as ErrorEvent;

    const sanitized = sanitizeEvent(event);

    expect(sanitized.exception?.values?.[0]?.value).toBe(
      "decrypt failed for [redacted]"
    );
  });

  it("redacts a hex AES key from the top-level event message", async () => {
    const { sanitizeEvent } = await loadSentry(DSN);

    const key = "a".repeat(64);
    const event = { message: `bad key: ${key}` } as ErrorEvent;

    const sanitized = sanitizeEvent(event);

    expect(sanitized.message).toBe("bad key: [redacted]");
  });

  it("no-ops capture helpers before initialization", async () => {
    const sentry = await loadSentry(undefined);

    sentry.captureException(new Error("x"));
    sentry.captureMessage("m");

    expect(sentryMock.captureException).not.toHaveBeenCalled();
    expect(sentryMock.captureMessage).not.toHaveBeenCalled();
  });

  it("forwards capture helpers with optional context after initialization", async () => {
    const sentry = await loadSentry(DSN);
    sentry.initSentry();

    const err = new Error("x");
    const ctx = { tags: { component: "scan-worker" } };
    sentry.captureException(err);
    sentry.captureException(err, ctx);
    sentry.captureMessage("m");

    expect(sentryMock.captureException).toHaveBeenCalledWith(err);
    expect(sentryMock.captureException).toHaveBeenCalledWith(err, ctx);
    expect(sentryMock.captureMessage).toHaveBeenCalledWith("m");
  });

  it("redacts secret strings inside event.extra while preserving non-strings", async () => {
    const { sanitizeEvent } = await loadSentry(DSN);

    const event = {
      extra: {
        token: `ghp_${"b".repeat(36)}`,
        attempt: 3,
      },
    } as unknown as ErrorEvent;

    const sanitized = sanitizeEvent(event);

    expect(sanitized.extra).toEqual({
      token: "[redacted]",
      attempt: 3,
    });
  });

  it("resolves flushSentry immediately when not initialized", async () => {
    const sentry = await loadSentry(undefined);

    await expect(sentry.flushSentry(1000)).resolves.toBe(true);
    expect(sentryMock.flush).not.toHaveBeenCalled();
  });

  it("delegates flushSentry to Sentry.flush after initialization", async () => {
    const sentry = await loadSentry(DSN);
    sentry.initSentry();

    await expect(sentry.flushSentry(1500)).resolves.toBe(true);
    expect(sentryMock.flush).toHaveBeenCalledWith(1500);
  });
});

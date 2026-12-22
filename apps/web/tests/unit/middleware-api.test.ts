import type { H3Event } from "h3";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn(() => new Response("ok")));
const captureExceptionMock = vi.hoisted(() => vi.fn());

vi.mock("server/sentry", () => ({
  captureException: captureExceptionMock,
}));

vi.mock("../../server/utils/hono", () => ({
  honoApp: { fetch: fetchMock },
}));

function makeEvent(rawPath: string, method = "GET"): H3Event {
  return {
    path: rawPath,
    node: {
      req: {
        method,
        headers: { host: "localhost:3000" },
        connection: {},
      },
    },
  } as unknown as H3Event;
}

describe("server/middleware/api", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards a real /api request to the Hono app", async () => {
    const { default: apiMiddleware } = await import(
      "../../server/middleware/api"
    );

    await apiMiddleware(makeEvent("/api/scans"));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const request = fetchMock.mock.calls[0]?.[0] as Request;
    expect(new URL(request.url).pathname).toBe("/api/scans");
  });

  it("does not forward a path-traversal request that normalizes outside /api", async () => {
    const { default: apiMiddleware } = await import(
      "../../server/middleware/api"
    );

    const result = await apiMiddleware(makeEvent("/api/../health"));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toBeUndefined();
  });

  it("captures unexpected gateway errors to Sentry and returns 500 JSON", async () => {
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const boom = new Error("upstream crashed");
    fetchMock.mockRejectedValueOnce(boom);

    const { default: apiMiddleware } = await import(
      "../../server/middleware/api"
    );

    const response = (await apiMiddleware(makeEvent("/api/scans"))) as Response;

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Internal Server Error" });
    expect(captureExceptionMock).toHaveBeenCalledWith(boom, {
      tags: { component: "api-gateway" },
    });
    errorSpy.mockRestore();
  });
});

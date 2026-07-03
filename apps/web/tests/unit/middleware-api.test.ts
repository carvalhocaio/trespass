import type { H3Event } from "h3";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn(() => new Response("ok")));

vi.mock("server", () => ({
  createApp: () => ({ fetch: fetchMock }),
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
});

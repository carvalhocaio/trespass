import type { H3Event } from "h3";
import { describe, expect, it } from "vitest";
import healthHandler from "../../server/routes/health.get";

describe("health.get handler", () => {
  it("resolves to { ok: true }", async () => {
    const event = {} as H3Event;
    const result = await healthHandler(event);
    expect(result).toEqual({ ok: true });
  });
});

import { describe, expect, it } from "vitest";
import {
  isTerminalStatus,
  parseScanStreamEvent,
} from "../../app/lib/scan-stream";

describe("scan-stream helpers", () => {
  it("parses valid SSE scan payloads and rejects malformed or unknown-status payloads", () => {
    const valid = parseScanStreamEvent(
      JSON.stringify({ status: "running", progress: [] })
    );
    expect(valid).toEqual({ status: "running", progress: [] });

    expect(parseScanStreamEvent("not-json")).toBeNull();
    expect(parseScanStreamEvent("null")).toBeNull();
    expect(parseScanStreamEvent('{"status":"unknown"}')).toBeNull();
    expect(parseScanStreamEvent("{}")).toBeNull();
  });

  it("identifies terminal statuses accurately", () => {
    expect(isTerminalStatus("queued")).toBe(false);
    expect(isTerminalStatus("running")).toBe(false);
    expect(isTerminalStatus("done")).toBe(true);
    expect(isTerminalStatus("error")).toBe(true);
    expect(isTerminalStatus("cancelled")).toBe(true);
  });
});

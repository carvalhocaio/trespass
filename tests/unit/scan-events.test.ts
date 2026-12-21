import {
  emitScanUpdate,
  isTerminalScanStatus,
  subscribeScanUpdates,
} from "@server/services/scanner/events";
import { describe, expect, it, vi } from "vitest";

describe("scanner events bus", () => {
  it("broadcasts updates only to subscribers of the matching scanId and cleans up on unsubscribe", () => {
    emitScanUpdate("no-listeners", { status: "running" });

    const listenerA = vi.fn();
    const listenerB = vi.fn();
    const unsubA = subscribeScanUpdates("scan-1", listenerA);
    const unsubB = subscribeScanUpdates("scan-1", listenerB);

    emitScanUpdate("scan-1", { status: "running", progress: [] });
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledTimes(1);

    unsubA();
    emitScanUpdate("scan-1", { status: "done" });
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledTimes(2);

    unsubB();
    unsubB();
    emitScanUpdate("scan-1", { status: "error", error: "late" });
    expect(listenerB).toHaveBeenCalledTimes(2);
  });

  it("identifies terminal scan statuses", () => {
    expect(isTerminalScanStatus("queued")).toBe(false);
    expect(isTerminalScanStatus("running")).toBe(false);
    expect(isTerminalScanStatus("done")).toBe(true);
    expect(isTerminalScanStatus("error")).toBe(true);
    expect(isTerminalScanStatus("cancelled")).toBe(true);
  });
});

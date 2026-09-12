import { describe, expect, it } from "vitest";
import { MAX_POLL_FAILURES, nextPollDelayMs } from "../../app/lib/polling";

const BASE = 2000;

describe("MAX_POLL_FAILURES", () => {
  it("tolerates five consecutive failures before giving up", () => {
    expect(MAX_POLL_FAILURES).toBe(5);
  });
});

describe("nextPollDelayMs", () => {
  it("keeps the base delay while polling is healthy", () => {
    expect(nextPollDelayMs(BASE, 0)).toBe(BASE);
  });

  it("keeps the base delay for a negative failure count", () => {
    expect(nextPollDelayMs(BASE, -1)).toBe(BASE);
  });

  it.each([
    [1, 2],
    [2, 4],
    [3, 8],
  ])("doubles the delay at %i failures (%ix base)", (failures, factor) => {
    expect(nextPollDelayMs(BASE, failures)).toBe(BASE * factor);
  });

  it.each([
    4,
    5,
    MAX_POLL_FAILURES,
    20,
  ])("caps the delay at 8x base at %i failures", (failures) => {
    expect(nextPollDelayMs(BASE, failures)).toBe(BASE * 8);
  });

  it("never exceeds 8x base across the whole failure budget", () => {
    for (let i = 0; i <= MAX_POLL_FAILURES; i++) {
      expect(nextPollDelayMs(BASE, i)).toBeLessThanOrEqual(BASE * 8);
      expect(nextPollDelayMs(BASE, i)).toBeGreaterThanOrEqual(BASE);
    }
  });

  it("scales the cap with a different base delay", () => {
    expect(nextPollDelayMs(500, 10)).toBe(4000);
  });
});

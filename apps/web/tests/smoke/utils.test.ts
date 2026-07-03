import { describe, expect, it } from "vitest";
import { cn } from "../../app/lib/utils";

describe("cn", () => {
  it("merges two class strings so both appear", () => {
    const result = cn("text-red-500", "font-bold");
    expect(result).toContain("text-red-500");
    expect(result).toContain("font-bold");
  });

  it("resolves Tailwind conflicts keeping the last utility", () => {
    const result = cn("p-2", "p-4");
    expect(result).toContain("p-4");
    expect(result).not.toContain("p-2");
  });

  it("ignores falsy and conditional values", () => {
    expect(cn("a", false, undefined, "c")).toBe("a c");
  });

  it("returns an empty string when called with no arguments", () => {
    expect(cn()).toBe("");
  });
});

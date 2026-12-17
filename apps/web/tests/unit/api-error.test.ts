import { describe, expect, it } from "vitest";
import { readApiErrorMessage } from "../../app/lib/api-error";

describe("readApiErrorMessage", () => {
  it("returns string data payload when present", () => {
    expect(readApiErrorMessage({ data: "  Custom error  " }, "fallback")).toBe(
      "Custom error"
    );
  });

  it("returns data.message or data.error when present on object payload", () => {
    expect(
      readApiErrorMessage(
        { data: { message: "Private repo requires PAT" } },
        "fallback"
      )
    ).toBe("Private repo requires PAT");

    expect(
      readApiErrorMessage(
        { data: { error: "Upstream rate limit" } },
        "fallback"
      )
    ).toBe("Upstream rate limit");
  });

  it("falls back to statusMessage, message, or the provided default", () => {
    expect(
      readApiErrorMessage(
        { data: { message: "   " }, statusMessage: "Unprocessable" },
        "fallback"
      )
    ).toBe("Unprocessable");

    expect(readApiErrorMessage(new Error("Network down"), "fallback")).toBe(
      "Network down"
    );

    expect(readApiErrorMessage(null, "fallback")).toBe("fallback");
    expect(readApiErrorMessage("raw string", "fallback")).toBe("fallback");
    expect(readApiErrorMessage({ message: "   " }, "fallback")).toBe(
      "fallback"
    );
  });
});

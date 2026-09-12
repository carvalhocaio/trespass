import { describe, expect, it } from "vitest";
import {
  getErrorStatus,
  isForbiddenError,
  isUnauthorizedError,
} from "../../app/lib/http-error";

describe("getErrorStatus", () => {
  it("reads statusCode from an ofetch FetchError shape", () => {
    expect(getErrorStatus({ statusCode: 404, message: "Not Found" })).toBe(404);
  });

  it("reads status from a Response-like shape", () => {
    expect(getErrorStatus(new Response("", { status: 503 }))).toBe(503);
  });

  it("prefers statusCode over status when both are present", () => {
    expect(getErrorStatus({ statusCode: 401, status: 500 })).toBe(401);
  });

  it("falls back to status when statusCode is not a number", () => {
    expect(getErrorStatus({ statusCode: "401", status: 401 })).toBe(401);
  });

  it("reads statusCode off an Error instance", () => {
    const error = Object.assign(new Error("Unauthorized"), {
      statusCode: 401,
    });
    expect(getErrorStatus(error)).toBe(401);
  });

  it("returns null for an Error without any status", () => {
    expect(getErrorStatus(new Error("boom"))).toBeNull();
  });

  it("returns null for an object with neither field", () => {
    expect(getErrorStatus({ message: "boom" })).toBeNull();
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "401"],
    ["a number", 401],
    ["a boolean", true],
  ])("returns null for %s", (_label, value) => {
    expect(getErrorStatus(value)).toBeNull();
  });

  it("returns null for a function", () => {
    expect(getErrorStatus(() => 401)).toBeNull();
  });
});

describe("isUnauthorizedError", () => {
  it("is true for status 401", () => {
    expect(isUnauthorizedError({ statusCode: 401 })).toBe(true);
  });

  it.each([
    400, 403, 404, 419, 500, 503,
  ])("is false for status %i", (status) => {
    expect(isUnauthorizedError({ statusCode: status })).toBe(false);
  });

  it("is true for a 401 Response-like shape", () => {
    expect(isUnauthorizedError(new Response("", { status: 401 }))).toBe(true);
  });

  it("is false when no status can be determined", () => {
    expect(isUnauthorizedError(new Error("network failure"))).toBe(false);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "401"],
  ])("is false for %s", (_label, value) => {
    expect(isUnauthorizedError(value)).toBe(false);
  });
});

describe("isForbiddenError", () => {
  it("is true for status 403", () => {
    expect(isForbiddenError({ statusCode: 403 })).toBe(true);
  });

  it.each([
    400, 401, 404, 419, 500, 503,
  ])("is false for status %i", (status) => {
    expect(isForbiddenError({ statusCode: status })).toBe(false);
  });

  it("is false when no status can be determined", () => {
    expect(isForbiddenError(new Error("network failure"))).toBe(false);
  });
});

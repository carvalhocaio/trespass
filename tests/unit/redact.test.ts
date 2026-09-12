import { REDACTED, redactSecrets, toRedactedMessage } from "@server/lib/redact";
import { describe, expect, it } from "vitest";

// Secret-shaped fixtures are assembled at runtime so no credential-looking
// literal is committed to this repository.
const CLASSIC_PAT = `ghp_${"a".repeat(36)}`;
const OAUTH_TOKEN = `gho_${"b".repeat(40)}`;
const FINE_GRAINED_PAT = `github_pat_${"c".repeat(30)}`;
const HEX_KEY = "a1b2c3d4".repeat(8);
const JWT = `eyJ${"a".repeat(10)}.eyJ${"b".repeat(10)}.${"c".repeat(20)}`;

describe("redactSecrets", () => {
  it("exposes the placeholder used for every redaction", () => {
    expect(REDACTED).toBe("[redacted]");
  });

  it.each([
    ["a classic GitHub PAT", CLASSIC_PAT],
    ["an OAuth token", OAUTH_TOKEN],
    ["a fine-grained PAT", FINE_GRAINED_PAT],
    ["a 64-char hex AES key", HEX_KEY],
    ["a JWT", JWT],
  ])("redacts %s", (_label, secret) => {
    const result = redactSecrets(`auth failed with ${secret} while scanning`);

    expect(result).not.toContain(secret);
    expect(result).toBe(`auth failed with ${REDACTED} while scanning`);
  });

  it.each([
    "ghp",
    "gho",
    "ghu",
    "ghs",
    "ghr",
  ])("redacts the %s_ token prefix", (prefix) => {
    const token = `${prefix}_${"x".repeat(36)}`;
    expect(redactSecrets(token)).toBe(REDACTED);
  });

  it("redacts every occurrence in the same message", () => {
    const text = `first ${CLASSIC_PAT} then ${HEX_KEY} end`;

    expect(redactSecrets(text)).toBe(`first ${REDACTED} then ${REDACTED} end`);
  });

  it("redacts secrets spread across multiple lines", () => {
    const text = `line one ${CLASSIC_PAT}\nline two ${JWT}`;

    expect(redactSecrets(text)).toBe(
      `line one ${REDACTED}\nline two ${REDACTED}`
    );
  });

  it("leaves a message without secrets untouched", () => {
    const text = "ECONNREFUSED contacting api.github.com";

    expect(redactSecrets(text)).toBe(text);
  });

  it("returns an empty string unchanged", () => {
    expect(redactSecrets("")).toBe("");
  });

  it("does not redact a hex string shorter than 64 chars", () => {
    const short = "a1b2c3d4".repeat(7);

    expect(redactSecrets(short)).toBe(short);
  });

  it("does not redact a token prefix that is too short", () => {
    const short = `ghp_${"a".repeat(10)}`;

    expect(redactSecrets(short)).toBe(short);
  });

  it("is case-insensitive for the hex key pattern", () => {
    const upper = HEX_KEY.toUpperCase();

    expect(redactSecrets(`key=${upper}`)).toBe(`key=${REDACTED}`);
  });

  it("is idempotent", () => {
    const once = redactSecrets(`token ${CLASSIC_PAT}`);

    expect(redactSecrets(once)).toBe(once);
  });
});

describe("toRedactedMessage", () => {
  it("uses the message of an Error and redacts it", () => {
    const err = new Error(`decrypt failed for ${CLASSIC_PAT}`);

    expect(toRedactedMessage(err)).toBe(`decrypt failed for ${REDACTED}`);
  });

  it("keeps a clean Error message intact", () => {
    expect(toRedactedMessage(new Error("scan timed out"))).toBe(
      "scan timed out"
    );
  });

  it("redacts the message of a subclassed Error", () => {
    class ScanError extends Error {}
    const err = new ScanError(`bad key ${HEX_KEY}`);

    expect(toRedactedMessage(err)).toBe(`bad key ${REDACTED}`);
  });

  it("stringifies and redacts a thrown string", () => {
    expect(toRedactedMessage(`raw ${JWT}`)).toBe(`raw ${REDACTED}`);
  });

  it.each([
    ["null", null, "null"],
    ["undefined", undefined, "undefined"],
    ["a number", 42, "42"],
    ["a boolean", false, "false"],
  ])("stringifies %s", (_label, thrown, expected) => {
    expect(toRedactedMessage(thrown)).toBe(expected);
  });

  it("stringifies a plain object without leaking a secret", () => {
    const result = toRedactedMessage({ token: CLASSIC_PAT });

    expect(result).not.toContain(CLASSIC_PAT);
    expect(result).toBe("[object Object]");
  });
});

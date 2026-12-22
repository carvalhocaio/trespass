import { describe, expect, it } from "vitest";

import { parseInline, parseMarkdown } from "../../app/lib/markdown";

describe("parseMarkdown", () => {
  it("returns empty array for empty or whitespace input", () => {
    expect(parseMarkdown("")).toEqual([]);
    expect(parseMarkdown("   \n\t  ")).toEqual([]);
  });

  it("extracts leading Package/CVE/Fixed in metadata and renders OSV sections", () => {
    const input = [
      "Package: decode-uri-component@0.2.2",
      "CVE: CVE-2026-45822",
      "Fixed in: 0.5.0",
      "",
      "### Impact",
      "Calls `decodeUriComponent()` on **untrusted** input.",
      "",
      "### Patches",
      "Upgrade to `decode-uri-component@0.5.0`.",
    ].join("\n");

    const blocks = parseMarkdown(input);
    expect(blocks).toEqual([
      {
        type: "meta",
        items: [
          { label: "Package", value: "decode-uri-component@0.2.2" },
          { label: "CVE", value: "CVE-2026-45822" },
          { label: "Fixed in", value: "0.5.0" },
        ],
      },
      {
        type: "heading",
        level: 3,
        tokens: [{ type: "text", value: "Impact" }],
      },
      {
        type: "paragraph",
        tokens: [
          { type: "text", value: "Calls " },
          { type: "code", value: "decodeUriComponent()" },
          { type: "text", value: " on " },
          { type: "strong", value: "untrusted" },
          { type: "text", value: " input." },
        ],
      },
      {
        type: "heading",
        level: 3,
        tokens: [{ type: "text", value: "Patches" }],
      },
      {
        type: "paragraph",
        tokens: [
          { type: "text", value: "Upgrade to " },
          { type: "code", value: "decode-uri-component@0.5.0" },
          { type: "text", value: "." },
        ],
      },
    ]);
  });

  it("parses fenced code blocks, ordered/unordered lists, blockquotes, italic, and https links", () => {
    const input = [
      "See [advisory](https://example.com/adv) for *details*.",
      "",
      "- first item",
      "- second item",
      "",
      "1. step one",
      "2. step two",
      "",
      "> note line",
      "> continued",
      "",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n");

    const blocks = parseMarkdown(input);
    expect(blocks).toEqual([
      {
        type: "paragraph",
        tokens: [
          { type: "text", value: "See " },
          { type: "link", label: "advisory", href: "https://example.com/adv" },
          { type: "text", value: " for " },
          { type: "em", value: "details" },
          { type: "text", value: "." },
        ],
      },
      {
        type: "list",
        ordered: false,
        items: [
          [{ type: "text", value: "first item" }],
          [{ type: "text", value: "second item" }],
        ],
      },
      {
        type: "list",
        ordered: true,
        items: [
          [{ type: "text", value: "step one" }],
          [{ type: "text", value: "step two" }],
        ],
      },
      {
        type: "quote",
        tokens: [{ type: "text", value: "note line continued" }],
      },
      {
        type: "code",
        language: "ts",
        text: "const x = 1;",
      },
    ]);
  });

  it("keeps raw HTML as plain text and rejects unsafe link protocols", () => {
    const htmlInput = '<script>alert(1)</script> <img src=x onerror="x()">';
    const blocks = parseMarkdown(htmlInput);
    expect(blocks).toEqual([
      {
        type: "paragraph",
        tokens: [{ type: "text", value: htmlInput }],
      },
    ]);

    const jsTokens = parseInline("[click](javascript:alert(1))");
    expect(jsTokens.every((t) => t.type === "text")).toBe(true);
    expect(
      jsTokens.map((t) => (t.type === "text" ? t.value : "")).join("")
    ).toBe("[click](javascript:alert(1))");
    expect(parseInline("[data](data:text/html,hi)")).toEqual([
      { type: "text", value: "[data](data:text/html,hi)" },
    ]);
  });
});

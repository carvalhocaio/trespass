export type InlineToken =
  | { type: "text"; value: string }
  | { type: "code"; value: string }
  | { type: "strong"; value: string }
  | { type: "em"; value: string }
  | { type: "link"; label: string; href: string };

export interface MetaItem {
  label: string;
  value: string;
}

export type MarkdownBlock =
  | { type: "meta"; items: MetaItem[] }
  | { type: "heading"; level: number; tokens: InlineToken[] }
  | { type: "code"; language: string; text: string }
  | { type: "list"; ordered: boolean; items: InlineToken[][] }
  | { type: "quote"; tokens: InlineToken[] }
  | { type: "paragraph"; tokens: InlineToken[] };

const SAFE_URL_RE = /^https?:\/\/[^\s)]+$/i;
const META_LINE_RE = /^(Package|CVE|Fixed in):\s+(.+)$/;
const HEADING_RE = /^(#{1,6})\s+(.+)$/;
const FENCE_RE = /^```([A-Za-z0-9_+-]*)\s*$/;
const UL_ITEM_RE = /^[-*+]\s+(.+)$/;
const OL_ITEM_RE = /^\d+\.\s+(.+)$/;
const QUOTE_RE = /^>\s?(.*)$/;
const LINE_SPLIT_RE = /\r?\n/;
const INLINE_TOKEN_RE =
  /`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*\n]+)\*/g;

function createMatchedInlineToken(match: RegExpExecArray): InlineToken {
  if (match[1] !== undefined) {
    return { type: "code", value: match[1] };
  }
  if (match[2] !== undefined && match[3] !== undefined) {
    return SAFE_URL_RE.test(match[3])
      ? { type: "link", label: match[2], href: match[3] }
      : { type: "text", value: match[0] };
  }
  if (match[4] !== undefined) {
    return { type: "strong", value: match[4] };
  }
  return { type: "em", value: match[5] ?? match[0] };
}

/**
 * Parses inline markdown (`code`, `[label](https://...)`, `**bold**`, `*italic*`)
 * into typed tokens without interpreting raw HTML.
 */
export function parseInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  INLINE_TOKEN_RE.lastIndex = 0;
  let lastIndex = 0;

  for (
    let match = INLINE_TOKEN_RE.exec(text);
    match !== null;
    match = INLINE_TOKEN_RE.exec(text)
  ) {
    if (match.index > lastIndex) {
      tokens.push({
        type: "text",
        value: text.slice(lastIndex, match.index),
      });
    }
    tokens.push(createMatchedInlineToken(match));
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", value: text.slice(lastIndex) });
  }
  return tokens;
}

function extractLeadingMeta(lines: string[]): {
  meta: MetaItem[];
  startIndex: number;
} {
  const meta: MetaItem[] = [];
  let idx = 0;

  while (idx < lines.length) {
    const trimmed = (lines[idx] ?? "").trim();
    const match = META_LINE_RE.exec(trimmed);
    if (!match) {
      break;
    }
    meta.push({
      label: match[1] ?? "",
      value: match[2] ?? "",
    });
    idx++;
  }

  while (idx < lines.length && (lines[idx] ?? "").trim() === "") {
    idx++;
  }

  return { meta, startIndex: idx };
}

function isBlockStarter(trimmed: string): boolean {
  return (
    trimmed === "" ||
    FENCE_RE.test(trimmed) ||
    HEADING_RE.test(trimmed) ||
    UL_ITEM_RE.test(trimmed) ||
    OL_ITEM_RE.test(trimmed) ||
    QUOTE_RE.test(trimmed)
  );
}

function readFencedCode(
  lines: string[],
  startIndex: number,
  language: string
): { block: MarkdownBlock; nextIndex: number } {
  const codeLines: string[] = [];
  let idx = startIndex + 1;

  while (idx < lines.length) {
    const line = lines[idx] ?? "";
    if (line.trim().startsWith("```")) {
      idx++;
      break;
    }
    codeLines.push(line);
    idx++;
  }

  return {
    block: { type: "code", language, text: codeLines.join("\n") },
    nextIndex: idx,
  };
}

function readList(
  lines: string[],
  startIndex: number,
  ordered: boolean
): { block: MarkdownBlock; nextIndex: number } {
  const itemRe = ordered ? OL_ITEM_RE : UL_ITEM_RE;
  const items: InlineToken[][] = [];
  let idx = startIndex;

  while (idx < lines.length) {
    const match = itemRe.exec((lines[idx] ?? "").trim());
    if (!match) {
      break;
    }
    items.push(parseInline(match[1] ?? ""));
    idx++;
  }

  return { block: { type: "list", ordered, items }, nextIndex: idx };
}

function readQuote(
  lines: string[],
  startIndex: number
): { block: MarkdownBlock; nextIndex: number } {
  const quoteLines: string[] = [];
  let idx = startIndex;

  while (idx < lines.length) {
    const match = QUOTE_RE.exec((lines[idx] ?? "").trim());
    if (!match) {
      break;
    }
    quoteLines.push(match[1] ?? "");
    idx++;
  }

  return {
    block: { type: "quote", tokens: parseInline(quoteLines.join(" ")) },
    nextIndex: idx,
  };
}

function readParagraph(
  lines: string[],
  startIndex: number
): { block: MarkdownBlock; nextIndex: number } {
  const paraLines: string[] = [];
  let idx = startIndex;

  while (idx < lines.length) {
    const trimmed = (lines[idx] ?? "").trim();
    if (isBlockStarter(trimmed)) {
      break;
    }
    paraLines.push(trimmed);
    idx++;
  }

  return {
    block: { type: "paragraph", tokens: parseInline(paraLines.join(" ")) },
    nextIndex: idx,
  };
}

function readNextBlock(
  lines: string[],
  index: number
): { block: MarkdownBlock; nextIndex: number } {
  const trimmed = (lines[index] ?? "").trim();

  const fenceMatch = FENCE_RE.exec(trimmed);
  if (fenceMatch) {
    return readFencedCode(lines, index, fenceMatch[1] ?? "");
  }

  const headingMatch = HEADING_RE.exec(trimmed);
  if (headingMatch) {
    return {
      block: {
        type: "heading",
        level: headingMatch[1]?.length ?? 3,
        tokens: parseInline(headingMatch[2] ?? ""),
      },
      nextIndex: index + 1,
    };
  }

  if (UL_ITEM_RE.test(trimmed)) {
    return readList(lines, index, false);
  }
  if (OL_ITEM_RE.test(trimmed)) {
    return readList(lines, index, true);
  }
  if (QUOTE_RE.test(trimmed)) {
    return readQuote(lines, index);
  }

  return readParagraph(lines, index);
}

/**
 * Parses finding descriptions and OSV advisories into a safe, static AST
 * for rendering in Vue templates without `v-html`.
 */
export function parseMarkdown(input: string): MarkdownBlock[] {
  if (!input.trim()) {
    return [];
  }

  const lines = input.split(LINE_SPLIT_RE);
  const blocks: MarkdownBlock[] = [];
  const { meta, startIndex } = extractLeadingMeta(lines);

  if (meta.length > 0) {
    blocks.push({ type: "meta", items: meta });
  }

  let idx = startIndex;
  while (idx < lines.length) {
    const trimmed = (lines[idx] ?? "").trim();
    if (trimmed === "") {
      idx++;
      continue;
    }
    const { block, nextIndex } = readNextBlock(lines, idx);
    blocks.push(block);
    idx = nextIndex;
  }

  return blocks;
}

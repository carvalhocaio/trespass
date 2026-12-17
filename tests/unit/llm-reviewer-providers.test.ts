import {
  isGroundedFinding,
  type LlmConfig,
  reviewFileWithLlm,
  testLlmConfig,
} from "@server/services/scanner/llm-reviewer";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@server/lib/logger", () => ({
  logger: {
    error: vi.fn(),
    fatal: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

const RAW_FINDING = {
  title: "Hardcoded credential",
  severity: "high",
  description: "A secret is embedded directly in source.",
  line: 5,
  snippet: "const key = 'abc123'",
  remediation: "Load the secret from an environment variable.",
};

const SAMPLE_SOURCE = [
  "// sample module",
  "const a = 1;",
  "const b = 2;",
  "const c = 3;",
  "const key = 'abc123'",
  "export { a, b, c, key };",
].join("\n");

function findingsJson(): string {
  return JSON.stringify({ findings: [RAW_FINDING] });
}

function openaiPayload(content: string): unknown {
  return { choices: [{ message: { content } }] };
}

function anthropicPayload(blocks: { type: string; text?: string }[]): unknown {
  return { content: blocks };
}

function googlePayload(text: string): unknown {
  return { candidates: [{ content: { parts: [{ text }] } }] };
}

function okResponse(payload: unknown) {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(payload),
    text: () => Promise.resolve(JSON.stringify(payload)),
  };
}

function stubFetch(payload: unknown): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn().mockResolvedValue(okResponse(payload));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const OPENAI_CONFIG: LlmConfig = {
  apiKey: "test-key",
  model: "gpt-4o-mini",
  provider: "openai",
};

const ANTHROPIC_CONFIG: LlmConfig = {
  apiKey: "test-key",
  model: "claude-3-5-sonnet",
  provider: "anthropic",
};

const GOOGLE_CONFIG: LlmConfig = {
  apiKey: "test-key",
  model: "gemini-1.5-flash",
  provider: "google",
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("reviewFileWithLlm — provider success paths", () => {
  it("parses an OpenAI response and maps the finding", async () => {
    const fetchMock = stubFetch(openaiPayload(findingsJson()));

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      OPENAI_CONFIG
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.openai.com/v1/chat/completions",
      expect.objectContaining({ method: "POST" })
    );
    expect(result.error).toBeNull();
    expect(result.findings).toEqual([
      {
        title: "Hardcoded credential",
        severity: "high",
        description: "A secret is embedded directly in source.",
        file: "src/app.ts",
        line: 5,
        snippet: "const key = 'abc123'",
        remediation: "Load the secret from an environment variable.",
      },
    ]);
  });

  it("parses an Anthropic response and maps the finding", async () => {
    const fetchMock = stubFetch(
      anthropicPayload([{ type: "text", text: findingsJson() }])
    );

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      ANTHROPIC_CONFIG
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.anthropic.com/v1/messages",
      expect.objectContaining({ method: "POST" })
    );
    expect(result.error).toBeNull();
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      title: "Hardcoded credential",
      severity: "high",
      file: "src/app.ts",
    });
  });

  it("extracts the text block even when it is not first (Anthropic)", async () => {
    stubFetch(
      anthropicPayload([
        { type: "thinking" },
        { type: "text", text: findingsJson() },
      ])
    );

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      ANTHROPIC_CONFIG
    );

    expect(result.error).toBeNull();
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].title).toBe("Hardcoded credential");
  });

  it("maps a null finding line to a null file line", async () => {
    const nullLineFinding = { ...RAW_FINDING, line: null };
    stubFetch(openaiPayload(JSON.stringify({ findings: [nullLineFinding] })));

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      OPENAI_CONFIG
    );

    expect(result.error).toBeNull();
    expect(result.findings[0].line).toBeNull();
  });

  it("parses a Google response and maps the finding", async () => {
    const fetchMock = stubFetch(googlePayload(findingsJson()));

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      GOOGLE_CONFIG
    );

    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain(
      "https://generativelanguage.googleapis.com/v1beta/models/"
    );
    expect(result.error).toBeNull();
    expect(result.findings[0]).toMatchObject({
      title: "Hardcoded credential",
      remediation: "Load the secret from an environment variable.",
      file: "src/app.ts",
    });
  });
});

describe("reviewFileWithLlm — provider selection errors", () => {
  it("surfaces an error for an unsupported provider without throwing", async () => {
    const fetchMock = stubFetch(openaiPayload(findingsJson()));
    const badConfig = {
      apiKey: "test-key",
      model: "some-model",
      provider: "mistral",
    } as unknown as LlmConfig;

    const result = await reviewFileWithLlm(
      "src/app.ts",
      "const x = 1;",
      badConfig
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.findings).toEqual([]);
    expect(result.error).toContain("Unsupported LLM provider");
  });

  it("rejects a dangerous google model name with URL metacharacters", async () => {
    const fetchMock = stubFetch(googlePayload(findingsJson()));
    const dangerousConfig: LlmConfig = {
      apiKey: "test-key",
      model: "gemini/../secret?x=1#frag",
      provider: "google",
    };

    const result = await reviewFileWithLlm(
      "src/app.ts",
      "const x = 1;",
      dangerousConfig
    );

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.findings).toEqual([]);
    expect(result.error).toContain("Invalid model identifier");
  });

  it("accepts a safe google model name", async () => {
    const fetchMock = stubFetch(googlePayload(findingsJson()));

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      GOOGLE_CONFIG
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.error).toBeNull();
    expect(result.findings).toHaveLength(1);
  });
});

function errorResponse(status: number, body: string) {
  return {
    ok: false,
    status,
    text: () => Promise.resolve(body),
  };
}

describe("reviewFileWithLlm — provider HTTP errors", () => {
  it("surfaces an Anthropic HTTP error without throwing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(errorResponse(503, "overloaded"))
    );

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      ANTHROPIC_CONFIG
    );

    expect(result.findings).toEqual([]);
    expect(result.error).toContain("Anthropic API error");
  });

  it("surfaces a Google HTTP error without throwing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(errorResponse(500, "server error"))
    );

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      GOOGLE_CONFIG
    );

    expect(result.findings).toEqual([]);
    expect(result.error).toContain("Google Gemini API error");
  });
});

describe("reviewFileWithLlm — extractJson behaviour", () => {
  it("parses JSON wrapped in a ```json fence", async () => {
    const fenced = `\`\`\`json\n${findingsJson()}\n\`\`\``;
    stubFetch(openaiPayload(fenced));

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      OPENAI_CONFIG
    );

    expect(result.error).toBeNull();
    expect(result.findings).toHaveLength(1);
  });

  it("falls back silently when the response has no braces", async () => {
    stubFetch(openaiPayload("no json here at all"));

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      OPENAI_CONFIG
    );

    expect(result.findings).toEqual([]);
    expect(result.error).toBeNull();
  });

  it("parses a JSON object surrounded by prose", async () => {
    const proseWrapped = `Here is the review: ${findingsJson()} — done.`;
    stubFetch(openaiPayload(proseWrapped));

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      OPENAI_CONFIG
    );

    expect(result.error).toBeNull();
    expect(result.findings).toHaveLength(1);
    expect(result.findings[0].title).toBe("Hardcoded credential");
  });
});

describe("reviewFileWithLlm — chunking", () => {
  const EMPTY = JSON.stringify({ findings: [] });

  it("caps calls at MAX_CHUNKS for content over 30000 chars", async () => {
    const fetchMock = stubFetch(openaiPayload(EMPTY));

    await reviewFileWithLlm("src/app.ts", "a".repeat(30_001), OPENAI_CONFIG);

    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("sends exactly one call for content of CHUNK_CHARS length", async () => {
    const fetchMock = stubFetch(openaiPayload(EMPTY));

    await reviewFileWithLlm("src/app.ts", "a".repeat(6000), OPENAI_CONFIG);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends two calls when content exceeds CHUNK_CHARS by one", async () => {
    const fetchMock = stubFetch(openaiPayload(EMPTY));

    await reviewFileWithLlm("src/app.ts", "a".repeat(6001), OPENAI_CONFIG);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

function openaiUserMessage(fetchMock: ReturnType<typeof vi.fn>): string {
  const [, init] = fetchMock.mock.calls[0];
  const body = JSON.parse((init as { body: string }).body) as {
    messages: { role: string; content: string }[];
  };
  const userEntry = body.messages.find((m) => m.role === "user");
  return userEntry?.content ?? "";
}

describe("reviewFileWithLlm — file context prompt branch", () => {
  const EMPTY = JSON.stringify({ findings: [] });

  it("marks test files as intentional fixtures", async () => {
    const fetchMock = stubFetch(openaiPayload(EMPTY));

    await reviewFileWithLlm(
      "src/__tests__/foo.test.ts",
      "const x = 1;",
      OPENAI_CONFIG
    );

    expect(openaiUserMessage(fetchMock)).toContain(
      "This is a test file. Credential-like strings are intentional test fixtures"
    );
  });

  it("marks normal files as production source code", async () => {
    const fetchMock = stubFetch(openaiPayload(EMPTY));

    await reviewFileWithLlm("src/app.ts", "const x = 1;", OPENAI_CONFIG);

    expect(openaiUserMessage(fetchMock)).toContain(
      "This is production source code."
    );
  });
});

describe("reviewFileWithLlm — prompt-injection hardening", () => {
  const EMPTY = JSON.stringify({ findings: [] });

  it("HTML-escapes angle brackets and ampersands from untrusted content", async () => {
    const fetchMock = stubFetch(openaiPayload(EMPTY));

    await reviewFileWithLlm(
      "src/app.ts",
      "<script>alert(1)</script> a & b",
      OPENAI_CONFIG
    );

    const [, init] = fetchMock.mock.calls[0];
    const rawBody = (init as { body: string }).body;

    expect(rawBody).toContain("&lt;script&gt;");
    expect(rawBody).toContain("&amp;");
    expect(rawBody).not.toContain("<script>");
  });
});

describe("reviewFileWithLlm — defensive fallbacks", () => {
  it("falls back to an empty object when OpenAI returns no choices", async () => {
    stubFetch({ choices: [] });

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      OPENAI_CONFIG
    );

    expect(result.error).toBeNull();
    expect(result.findings).toEqual([]);
  });

  it("falls back to an empty object when Anthropic returns no text block", async () => {
    stubFetch(anthropicPayload([{ type: "image" }]));

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      ANTHROPIC_CONFIG
    );

    expect(result.error).toBeNull();
    expect(result.findings).toEqual([]);
  });

  it("falls back to an empty object when Google returns no candidates", async () => {
    stubFetch({ candidates: [] });

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      GOOGLE_CONFIG
    );

    expect(result.error).toBeNull();
    expect(result.findings).toEqual([]);
  });

  it("defaults a missing snippet to null", async () => {
    const { snippet, ...findingWithoutSnippet } = RAW_FINDING;
    stubFetch(
      openaiPayload(JSON.stringify({ findings: [findingWithoutSnippet] }))
    );

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      OPENAI_CONFIG
    );

    expect(result.findings[0].snippet).toBeNull();
  });

  it("stringifies a non-Error rejection as the error message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue("network cable unplugged")
    );

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      OPENAI_CONFIG
    );

    expect(result.error).toBe("network cable unplugged");
    expect(result.findings).toEqual([]);
  });
});

describe("testLlmConfig", () => {
  it("validates openai, anthropic, and google providers and throws on HTTP error", async () => {
    const fetchMock = stubFetch({ id: "ok" });

    await expect(testLlmConfig(OPENAI_CONFIG)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.openai.com/v1/models/gpt-4o-mini",
      expect.objectContaining({
        headers: { Authorization: "Bearer test-key" },
      })
    );

    await expect(testLlmConfig(ANTHROPIC_CONFIG)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.anthropic.com/v1/messages",
      expect.objectContaining({ method: "POST" })
    );

    await expect(testLlmConfig(GOOGLE_CONFIG)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash",
      expect.objectContaining({
        headers: { "x-goog-api-key": "test-key" },
      })
    );

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 401 })
    );
    await expect(testLlmConfig(OPENAI_CONFIG)).rejects.toThrow(
      "openai API error (HTTP 401)"
    );
  });
});

describe("reviewFileWithLlm — evidence grounding & static context", () => {
  it("discards findings with out-of-bounds lines or hallucinated snippets", async () => {
    const outOfRange = { ...RAW_FINDING, line: 99 };
    const zeroLine = { ...RAW_FINDING, line: 0 };
    const nonIntLine = { ...RAW_FINDING, line: 2.5 };
    const hallucinatedSnippet = {
      ...RAW_FINDING,
      line: 2,
      snippet: "execSync(completelyInventedCode)",
    };
    const grounded = {
      ...RAW_FINDING,
      title: "Grounded issue",
      line: 5,
      snippet: "  const   key = 'abc123'  ",
    };
    stubFetch(
      openaiPayload(
        JSON.stringify({
          findings: [
            outOfRange,
            zeroLine,
            nonIntLine,
            hallucinatedSnippet,
            grounded,
          ],
        })
      )
    );

    const result = await reviewFileWithLlm(
      "src/app.ts",
      SAMPLE_SOURCE,
      OPENAI_CONFIG
    );

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.title).toBe("Grounded issue");
  });

  it("checks long snippets by 60-char normalized prefix and allows null/empty snippets", () => {
    const longLine =
      "const veryLongAssignmentIdentifier = verifySignatureWithSecretAndReturnPayload(token, secretKey);";
    expect(
      isGroundedFinding(
        {
          line: 1,
          snippet: `${longLine.slice(0, 62)}extra_suffix_if_truncated`,
        },
        1,
        longLine
      )
    ).toBe(true);
    expect(isGroundedFinding({ line: null, snippet: "   " }, 1, longLine)).toBe(
      true
    );
    expect(isGroundedFinding({ line: 1, snippet: null }, 1, longLine)).toBe(
      true
    );
  });

  it("includes escaped <static_findings> context when provided and omits it when empty", async () => {
    const fetchMock = stubFetch(
      openaiPayload(JSON.stringify({ findings: [] }))
    );

    await reviewFileWithLlm("src/app.ts", SAMPLE_SOURCE, OPENAI_CONFIG, []);
    expect(openaiUserMessage(fetchMock)).not.toContain("<static_findings>");

    fetchMock.mockClear();
    await reviewFileWithLlm("src/app.ts", SAMPLE_SOURCE, OPENAI_CONFIG, [
      {
        category: "sast",
        line: 5,
        ruleId: "eval-usage",
        severity: "critical",
        title: "Dangerous <eval> usage",
      },
      {
        category: "dependency",
        line: null,
        ruleId: null,
        severity: "high",
        title: "Outdated pkg",
      },
    ]);

    const msg = openaiUserMessage(fetchMock);
    expect(msg).toContain("<static_findings>");
    expect(msg).toContain(
      "- [critical/sast] line 5 (eval-usage): Dangerous &lt;eval&gt; usage"
    );
    expect(msg).toContain("- [high/dependency]: Outdated pkg");
  });
});

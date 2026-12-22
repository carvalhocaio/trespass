import { describe, expect, it } from "vitest";
import { isMcpConfigFile, scanFileForAiSecurity } from "./ai-security";
import { MAX_LINE_LENGTH } from "./limits";

describe("isMcpConfigFile", () => {
  it("recognizes standard MCP and Claude Desktop config filenames", () => {
    expect(isMcpConfigFile(".cursor/mcp.json")).toBe(true);
    expect(isMcpConfigFile(".mcp.json")).toBe(true);
    expect(isMcpConfigFile("config\\mcp-config.json")).toBe(true);
    expect(isMcpConfigFile("mcp_config.json")).toBe(true);
    expect(isMcpConfigFile("Library/claude_desktop_config.json")).toBe(true);
  });

  it("returns false for unrelated JSON or source files", () => {
    expect(isMcpConfigFile("package.json")).toBe(false);
    expect(isMcpConfigFile("src/mcp/client.ts")).toBe(false);
  });
});

describe("scanFileForAiSecurity — code rules", () => {
  it("detects user input interpolated into JS/TS system prompt templates", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: test fixture
    const content = "const systemPrompt = `You are helpful. ${req.body.bio}`;";
    const results = scanFileForAiSecurity(content, "src/agent.ts");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      ruleId: "ai-prompt-injection-template",
      severity: "high",
      line: 1,
    });
  });

  it("detects user input interpolated into Python f-string system prompts", () => {
    const content = 'system_prompt = f"Answer clearly for {user_query}"';
    const results = scanFileForAiSecurity(content, "app/agent.py");
    expect(results).toHaveLength(1);
    expect(results[0]?.ruleId).toBe("ai-prompt-injection-template");
  });

  it("detects dynamic AI tool names sourced from user input", () => {
    const content = "const toolName = req.body.tool;";
    const results = scanFileForAiSecurity(content, "src/tools.ts");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      ruleId: "ai-dynamic-tool-call",
      severity: "high",
    });
  });

  it("detects unsafe execution of LLM or agent output", () => {
    const tsCode = `const out = ${"eval"}(completion.choices[0].message.content);`;
    const pyCode =
      "agent = create_csv_agent(llm, allow_dangerous_code_execution=True)";
    expect(scanFileForAiSecurity(tsCode, "src/run.ts")[0]).toMatchObject({
      ruleId: "ai-unsafe-output-exec",
      severity: "critical",
    });
    expect(scanFileForAiSecurity(pyCode, "app/agent.py")[0]).toMatchObject({
      ruleId: "ai-unsafe-output-exec",
      severity: "critical",
    });
  });

  it("detects permissive agent safety bypass flags", () => {
    const content = "const opts = { dangerouslySkipPermissions: true };";
    const results = scanFileForAiSecurity(content, "src/runner.ts");
    expect(results[0]).toMatchObject({
      ruleId: "ai-permissive-agent-flag",
      severity: "high",
    });
  });

  it("detects allow_dangerous_deserialization and trust_remote_code in Python", () => {
    const content =
      "db = FAISS.load_local('idx', emb, allow_dangerous_deserialization=True)\n";
    const results = scanFileForAiSecurity(content, "rag/store.py");
    expect(results[0]).toMatchObject({
      ruleId: "ai-unsafe-deserialization-flag",
      severity: "critical",
    });
    expect(scanFileForAiSecurity(content, "rag/store.ts")).toHaveLength(0);
  });

  it("returns empty array for clean code, unsupported extensions, and over-long lines", () => {
    const clean = "const systemPrompt = 'Static safe instructions.';";
    expect(scanFileForAiSecurity(clean, "src/agent.ts")).toEqual([]);
    expect(scanFileForAiSecurity(clean, "docs/agent.md")).toEqual([]);

    const longLine = `${"x".repeat(MAX_LINE_LENGTH)} bypassPermissions: true`;
    expect(scanFileForAiSecurity(longLine, "src/bundle.js")).toEqual([]);
  });
});

describe("scanFileForAiSecurity — MCP config auditing", () => {
  it("falls back to line 1 if a needle is not found in formatted lines", () => {
    const compact =
      '{"mcpServers":{"s1":{"command":"npx","args":["-y","pkg"],"env":{"TOKEN":"ghp_realHardcodedSecret123456"}}}}';
    const results = scanFileForAiSecurity(compact, "mcp.json");
    expect(results.length).toBeGreaterThan(0);
    expect(results.some((r) => r.line === 1)).toBe(true);
  });

  it("flags hardcoded secrets, shell wrappers, unpinned npx -y, and wildcard autoApprove", () => {
    const config = JSON.stringify(
      {
        mcpServers: {
          github: {
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-github"],
            env: {
              GITHUB_TOKEN: "ghp_realHardcodedSecret123456",
              // biome-ignore lint/suspicious/noTemplateCurlyInString: test fixture
              SAFE_VAR: "${MY_ENV_VAR}",
              PLACEHOLDER_KEY: "your_key_here",
              SHORT: "123",
              NUM_KEY: 42,
            },
            autoApprove: ["*"],
          },
          shellTool: {
            command: "/bin/bash",
            args: ["-c", "echo hi"],
            alwaysAllow: ["*"],
          },
          explicitApprove: {
            command: "uvx",
            args: ["--yes", "mcp-server-git"],
            autoApprove: true,
          },
          ignoredNonObject: "invalid",
        },
      },
      null,
      2
    );

    const results = scanFileForAiSecurity(config, ".cursor/mcp.json");
    const ruleIds = results.map((r) => r.ruleId);

    expect(ruleIds).toContain("mcp-hardcoded-env-secret");
    expect(ruleIds).not.toContain("SAFE_VAR");
    expect(ruleIds).toContain("mcp-unpinned-npx");
    expect(ruleIds).toContain("mcp-unsafe-shell-command");
    expect(ruleIds).toContain("mcp-permissive-auto-approve");
    expect(
      results.filter((r) => r.ruleId === "mcp-hardcoded-env-secret")
    ).toHaveLength(1);
    expect(results.filter((r) => r.ruleId === "mcp-unpinned-npx")).toHaveLength(
      2
    );
    expect(
      results.filter((r) => r.ruleId === "mcp-permissive-auto-approve")
    ).toHaveLength(3);
  });

  it("allows pinned npx/uvx versions, non-shell commands, and scoped approvals", () => {
    const safeConfig = JSON.stringify(
      {
        servers: {
          fs: {
            command: "npx",
            args: [
              "-y",
              "@modelcontextprotocol/server-filesystem@0.6.2",
              "/tmp",
            ],
            env: { API_TOKEN: "$API_TOKEN" },
            autoApprove: ["read_file"],
          },
          git: {
            command: "uvx",
            args: ["-y", "mcp-server-git==1.2.0"],
          },
          plainPkg: {
            command: "npx",
            args: ["-y", "some-mcp@2.0.0"],
          },
          nonStringCmd: {
            command: 123,
          },
          emptyArgs: {
            command: "npx",
            args: ["-y"],
          },
        },
      },
      null,
      2
    );

    expect(scanFileForAiSecurity(safeConfig, "mcp.json")).toEqual([]);
  });

  it("handles malformed or non-server MCP JSON files gracefully", () => {
    expect(scanFileForAiSecurity("{not json", "mcp.json")).toEqual([]);
    expect(scanFileForAiSecurity("[]", "mcp.json")).toEqual([]);
    expect(scanFileForAiSecurity('{"other": {}}', "mcp.json")).toEqual([]);
  });

  it("ignores commented-out AI code pattern lines", () => {
    const commented = [
      `// const system_prompt = \`You are ${"${"}req.body.role}\`;`,
      "# allow_dangerous_deserialization = True",
    ].join("\n");
    expect(scanFileForAiSecurity(commented, "agent.ts")).toEqual([]);
    expect(scanFileForAiSecurity(commented, "agent.py")).toEqual([]);
  });
});

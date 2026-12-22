import { truncateLine } from "./limits";

export interface AiSecurityMatch {
  description: string;
  line: number;
  remediation: string;
  ruleId: string;
  severity: "critical" | "high" | "medium" | "low" | "info";
  snippet: string;
  title: string;
}

interface AiCodePattern {
  description: string;
  extensions: string[];
  id: string;
  regex: RegExp;
  remediation: string;
  severity: AiSecurityMatch["severity"];
  title: string;
}

const CODE_PATTERNS: AiCodePattern[] = [
  {
    id: "ai-prompt-injection-template",
    title: "User Input Interpolated into System Prompt",
    description:
      "Interpolating user-controlled variables into an AI system prompt template enables prompt injection (OWASP LLM01).",
    severity: "high",
    remediation:
      "Keep system prompts static and pass untrusted user input inside dedicated user message turns or delimited data blocks.",
    regex:
      // trespass-ignore-next-line: command-injection — detector regex source
      /(?:system(?:_?prompt|_?message)?)\s*[=:]\s*(?:`[^`]*\$\{|f['"][^'"]*\{)[^}]*(?:req|request|input|user|body|query|param)/i,
    extensions: ["ts", "tsx", "js", "jsx", "mjs", "cjs", "py"],
  },
  {
    id: "ai-dynamic-tool-call",
    title: "Dynamic AI Tool Name from User Input",
    description:
      "Deriving AI tool or function names from user-controlled input lets attackers invoke unintended tools.",
    severity: "high",
    remediation:
      "Resolve tool names against an explicit allowlist before invoking any agent tool or function.",
    regex: /tool(?:s|_name|Name)\s*[=:]\s*(?:req|request|input|body|query)/i,
    extensions: ["ts", "tsx", "js", "jsx", "mjs", "cjs", "py"],
  },
  {
    id: "ai-unsafe-output-exec",
    title: "Unsafe Execution of LLM/Agent Output",
    description:
      "Passing unvalidated LLM or agent output into code/shell execution sinks enables remote code execution (OWASP LLM05).",
    severity: "critical",
    remediation:
      "Never execute raw model output with eval/exec/shell. Run untrusted code inside isolated sandboxes or use structured tool schemas.",
    regex:
      /(?:eval|exec|execSync|Function|subprocess\.(?:run|Popen|call))\s*\([^)]*(?:completion|llm|model|assistant|agent|ai_response|llm_output|response\.choices|message\.content)|allow_dangerous_code_execution\s*[=:]\s*(?:true|True)/,
    extensions: ["ts", "tsx", "js", "jsx", "mjs", "cjs", "py"],
  },
  {
    id: "ai-permissive-agent-flag",
    title: "Permissive AI Agent Safety Bypass Flag",
    description:
      "Disabling agent permission checks or auto-approving all tool executions removes human-in-the-loop safeguards (OWASP LLM06).",
    severity: "high",
    remediation:
      "Require explicit approval for sensitive tool calls and scope agent permissions to the minimum required actions.",
    regex:
      /(?:bypassPermissions|dangerouslySkipPermissions|dangerouslyAllowAllTools|autoApproveAll|allowAllTools|skipPermissionCheck)\s*[=:]\s*(?:true|True)/,
    extensions: ["ts", "tsx", "js", "jsx", "mjs", "cjs", "py"],
  },
  {
    id: "ai-unsafe-deserialization-flag",
    title: "Unsafe AI Model / Vector Store Deserialization Enabled",
    description:
      "Enabling allow_dangerous_deserialization or trust_remote_code executes arbitrary Python code when loading external artifacts.",
    severity: "critical",
    remediation:
      "Disable pickle/remote code execution when loading untrusted models or indexes; prefer safetensors and pinned revisions.",
    regex: /(?:allow_dangerous_deserialization|trust_remote_code)\s*=\s*True/,
    extensions: ["py"],
  },
];

const MCP_CONFIG_NAMES = new Set([
  "mcp.json",
  ".mcp.json",
  "mcp-config.json",
  "mcp_config.json",
  "claude_desktop_config.json",
]);

const MCP_SECRET_KEY_RE = /key|token|secret|password|passwd|auth|credential/i;
const MCP_PLACEHOLDER_RE =
  /example|placeholder|your[_-]?|xxx+|dummy|fake|changeme/i;
const MCP_SHELL_COMMANDS = new Set([
  "sh",
  "bash",
  "zsh",
  "cmd",
  "cmd.exe",
  "powershell",
  "pwsh",
]);
const MCP_SHELL_FLAGS = new Set(["-c", "/c", "-command"]);

/**
 * Returns true if the file path targets a known MCP client/server config file.
 */
export function isMcpConfigFile(filePath: string): boolean {
  const baseName =
    filePath.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? "";
  return MCP_CONFIG_NAMES.has(baseName);
}

function getExtension(filePath: string): string {
  return filePath.split(".").pop()?.toLowerCase() ?? "";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findLineNumber(lines: string[], needle: string): number {
  for (let i = 0; i < lines.length; i++) {
    if ((lines[i] ?? "").includes(needle)) {
      return i + 1;
    }
  }
  return 1;
}

function extractBaseCommand(command: unknown): string {
  if (typeof command !== "string") {
    return "";
  }
  const parts = command.trim().replace(/\\/g, "/").split("/");
  return (parts.at(-1) ?? "").toLowerCase();
}

function isPinnedPackage(pkg: string, runner: string): boolean {
  if (runner === "uvx" && pkg.includes("==")) {
    return true;
  }
  const atStart = pkg.startsWith("@") ? 1 : 0;
  return pkg.indexOf("@", atStart) !== -1;
}

function collectMcpEnvSecrets(
  serverName: string,
  cfg: Record<string, unknown>,
  lines: string[],
  filePath: string
): AiSecurityMatch[] {
  if (!isPlainObject(cfg.env)) {
    return [];
  }
  const found: AiSecurityMatch[] = [];
  for (const [envKey, envVal] of Object.entries(cfg.env)) {
    if (typeof envVal !== "string") {
      continue;
    }
    const trimmed = envVal.trim();
    if (
      !MCP_SECRET_KEY_RE.test(envKey) ||
      trimmed.length < 6 ||
      trimmed.startsWith("$") ||
      MCP_PLACEHOLDER_RE.test(trimmed)
    ) {
      continue;
    }
    const line = findLineNumber(lines, `"${envKey}"`);
    found.push({
      ruleId: "mcp-hardcoded-env-secret",
      title: `Hardcoded Secret in MCP Server '${serverName}' Env (${filePath})`,
      description: `Environment variable '${envKey}' for MCP server '${serverName}' contains a hardcoded secret instead of an env reference.`,
      severity: "critical",
      line,
      snippet: (lines[line - 1] ?? "").trim().slice(0, 200),
      remediation:
        "Replace hardcoded secrets in MCP configuration with variable references (e.g., $VAR_NAME) or OS keychain injection.",
    });
  }
  return found;
}

function checkMcpCommandRisks(
  serverName: string,
  cfg: Record<string, unknown>,
  lines: string[],
  filePath: string
): AiSecurityMatch[] {
  const found: AiSecurityMatch[] = [];
  const baseCmd = extractBaseCommand(cfg.command);
  const args = Array.isArray(cfg.args) ? cfg.args : [];
  const serverLine = findLineNumber(lines, `"${serverName}"`);
  const snippet = (lines[serverLine - 1] ?? "").trim().slice(0, 200);

  const hasShellFlag = args.some(
    (arg) => typeof arg === "string" && MCP_SHELL_FLAGS.has(arg.toLowerCase())
  );
  if (MCP_SHELL_COMMANDS.has(baseCmd) && hasShellFlag) {
    found.push({
      ruleId: "mcp-unsafe-shell-command",
      title: `MCP Server '${serverName}' Invokes Interactive Shell (${filePath})`,
      description: `MCP server '${serverName}' spawns '${baseCmd}' with a shell command flag, widening command-injection exposure.`,
      severity: "high",
      line: serverLine,
      snippet,
      remediation:
        "Invoke the target executable directly with a fixed argument array instead of wrapping commands in a shell.",
    });
  }

  const hasAutoConfirm = args.some((arg) => arg === "-y" || arg === "--yes");
  const pkgArg = args.find(
    (arg): arg is string => typeof arg === "string" && !arg.startsWith("-")
  );
  if (
    (baseCmd === "npx" || baseCmd === "uvx") &&
    hasAutoConfirm &&
    pkgArg &&
    !isPinnedPackage(pkgArg, baseCmd)
  ) {
    found.push({
      ruleId: "mcp-unpinned-npx",
      title: `Unpinned Auto-Installed Package in MCP Server '${serverName}' (${filePath})`,
      description: `MCP server '${serverName}' runs '${baseCmd} -y ${pkgArg}' without a pinned version, risking supply-chain compromise.`,
      severity: "medium",
      line: serverLine,
      snippet,
      remediation:
        "Pin an exact package version (e.g., pkg@1.2.3 or pkg==1.2.3) so unreviewed upstream releases are not fetched automatically.",
    });
  }

  return found;
}

function checkMcpAutoApprove(
  serverName: string,
  cfg: Record<string, unknown>,
  lines: string[],
  filePath: string
): AiSecurityMatch | null {
  const autoApproveAll =
    cfg.autoApprove === true ||
    (Array.isArray(cfg.autoApprove) && cfg.autoApprove.includes("*")) ||
    (Array.isArray(cfg.alwaysAllow) && cfg.alwaysAllow.includes("*"));
  if (!autoApproveAll) {
    return null;
  }
  const line = findLineNumber(lines, `"${serverName}"`);
  return {
    ruleId: "mcp-permissive-auto-approve",
    title: `Wildcard Auto-Approve in MCP Server '${serverName}' (${filePath})`,
    description: `MCP server '${serverName}' auto-approves all tool invocations without user confirmation.`,
    severity: "high",
    line,
    snippet: (lines[line - 1] ?? "").trim().slice(0, 200),
    remediation:
      "Restrict autoApprove / alwaysAllow to read-only, non-destructive tools instead of granting blanket wildcard approval.",
  };
}

function scanMcpConfig(content: string, filePath: string): AiSecurityMatch[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [];
  }
  if (!isPlainObject(parsed)) {
    return [];
  }
  const servers = parsed.mcpServers ?? parsed.servers;
  if (!isPlainObject(servers)) {
    return [];
  }

  const lines = content.split("\n");
  const matches: AiSecurityMatch[] = [];

  for (const [serverName, rawCfg] of Object.entries(servers)) {
    if (!isPlainObject(rawCfg)) {
      continue;
    }
    matches.push(...collectMcpEnvSecrets(serverName, rawCfg, lines, filePath));
    matches.push(...checkMcpCommandRisks(serverName, rawCfg, lines, filePath));
    const approveMatch = checkMcpAutoApprove(
      serverName,
      rawCfg,
      lines,
      filePath
    );
    if (approveMatch) {
      matches.push(approveMatch);
    }
  }

  return matches;
}

function isCommentLine(line: string): boolean {
  const trimmed = line.trimStart();
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("*") ||
    trimmed.startsWith("/*")
  );
}

function scanCodeForAiPatterns(
  content: string,
  filePath: string
): AiSecurityMatch[] {
  const ext = getExtension(filePath);
  const applicable = CODE_PATTERNS.filter((p) => p.extensions.includes(ext));
  if (applicable.length === 0) {
    return [];
  }

  const lines = content.split("\n");
  const matches: AiSecurityMatch[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = truncateLine(lines[i] ?? "");
    if (isCommentLine(line)) {
      continue;
    }
    for (const pattern of applicable) {
      if (!pattern.regex.test(line)) {
        continue;
      }
      matches.push({
        ruleId: pattern.id,
        title: pattern.title,
        description: pattern.description,
        severity: pattern.severity,
        line: i + 1,
        snippet: line.trim().slice(0, 300),
        remediation: pattern.remediation,
      });
    }
  }

  return matches;
}

/**
 * Scans source code and MCP server configuration files for AI, agent,
 * and Model Context Protocol security risks.
 */
export function scanFileForAiSecurity(
  content: string,
  filePath: string
): AiSecurityMatch[] {
  if (isMcpConfigFile(filePath)) {
    return scanMcpConfig(content, filePath);
  }
  return scanCodeForAiPatterns(content, filePath);
}

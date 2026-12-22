import { describe, expect, it } from "vitest";
import { MAX_LINE_LENGTH } from "./limits";
import { scanFileForPatterns } from "./sast-patterns";

describe("scanFileForPatterns", () => {
  it("deduplicates pattern matches on the same line", () => {
    const content = `const r1 = ${"eval"}(a); const r2 = ${"eval"}(b);`;
    const results = scanFileForPatterns(content, "script.ts");
    const evalResults = results.filter((r) => r.ruleId === "eval-usage");
    expect(evalResults).toHaveLength(1);
  });

  it("detects eval in TypeScript files", () => {
    const content = `const result = ${"eval"}(userInput)`;
    const results = scanFileForPatterns(content, "script.ts");
    expect(results.some((r) => r.title.includes("eval"))).toBe(true);
    expect(results[0]?.severity).toBe("critical");
  });

  it("does NOT flag eval in .py files (extension filter)", () => {
    const content = `result = ${"eval"}(user_input)`;
    const results = scanFileForPatterns(content, "script.py");
    // eval pattern only applies to ts, js, mjs, cjs
    expect(results.some((r) => r.title.includes("eval"))).toBe(false);
  });

  it("detects potential SQL injection via string concatenation", () => {
    const content = `const ${"query"} = "SELECT * FROM users WHERE id = " + id`;
    const results = scanFileForPatterns(content, "repo.ts");
    expect(results.some((r) => r.title.includes("SQL"))).toBe(true);
    expect(results[0]?.severity).toBe("critical");
  });

  it("does NOT flag static or parameterized SQL queries", () => {
    const content = [
      'const rows = await db.query("SELECT * FROM users WHERE id = $1", [id]);',
      "const res = sql`SELECT 1`;",
    ].join("\n");
    expect(scanFileForPatterns(content, "repo.ts")).toHaveLength(0);
  });

  it("detects dynamic command execution and shell:true while ignoring static literals", () => {
    const safe = [
      'execSync("git rev-parse HEAD");',
      'subprocess.run(["git", "status"])',
    ].join("\n");
    expect(scanFileForPatterns(safe, "build.ts")).toHaveLength(0);

    const risky = [
      `child_process.exec(\`ls ${"${"}dir}\`);`,
      "cp.execSync(userCmd);",
      'spawn("sh", ["-c", cmd], { shell: true });',
    ].join("\n");
    const tsMatches = scanFileForPatterns(risky, "runner.ts");
    expect(
      tsMatches.filter((r) => r.ruleId === "command-injection")
    ).toHaveLength(3);

    const pyRisky = "subprocess.run(cmd, shell=True)";
    const pyMatches = scanFileForPatterns(pyRisky, "runner.py");
    expect(pyMatches.some((r) => r.ruleId === "command-injection")).toBe(true);
  });

  it("ignores Math.random() in UI/jitter but flags security contexts", () => {
    const uiCode = "const jitter = Math.random() * 100;";
    expect(scanFileForPatterns(uiCode, "chart.ts")).toHaveLength(0);

    const content = `const token = ${"Math.random"}().toString(36)`;
    const results = scanFileForPatterns(content, "auth.ts");
    expect(results.some((r) => r.title.includes("Non-Cryptographic"))).toBe(
      true
    );
    expect(results[0]?.severity).toBe("high");
  });

  it("detects MD5 usage as weak hash", () => {
    const content = `const hash = ${"md5"}(password)`;
    const results = scanFileForPatterns(content, "hash.ts");
    expect(results.some((r) => r.title.includes("MD5"))).toBe(true);
    expect(results[0]?.severity).toBe("high");
  });

  it("detects SHA-1 as weak hash", () => {
    const content = `const sig = ${"sha1"}(data)`;
    const results = scanFileForPatterns(content, "crypto.ts");
    expect(results.some((r) => r.title.includes("SHA-1"))).toBe(true);
  });

  it("detects innerHTML assignment as potential XSS", () => {
    const content = `element.${"innerHTML"} = userContent`;
    const results = scanFileForPatterns(content, "dom.ts");
    expect(results.some((r) => r.title.includes("innerHTML"))).toBe(true);
    expect(results[0]?.severity).toBe("high");
  });

  it("detects TLS/SSL verification disabled", () => {
    const content = `const agent = new https.Agent({ ${"rejectUnauthorized"}: false })`;
    const results = scanFileForPatterns(content, "http.ts");
    expect(results.some((r) => r.title.includes("TLS"))).toBe(true);
    expect(results[0]?.severity).toBe("critical");
  });

  it("detects JWT 'none' algorithm acceptance", () => {
    const content = `verify(token, secret, { algorithms: ['${"none"}'] })`;
    const results = scanFileForPatterns(content, "auth.ts");
    expect(results.some((r) => r.title.includes("JWT"))).toBe(true);
    expect(results[0]?.severity).toBe("critical");
  });

  it("detects MD5 and SHA-1 via createHash and Go/Python APIs", () => {
    const tsHash =
      "const h = crypto.createHash('md5').update(x).digest('hex');";
    expect(
      scanFileForPatterns(tsHash, "hash.ts").some(
        (r) => r.ruleId === "weak-hash-md5"
      )
    ).toBe(true);

    const goSha = "h := sha1.New()";
    expect(
      scanFileForPatterns(goSha, "hash.go").some(
        (r) => r.ruleId === "weak-hash-sha1"
      )
    ).toBe(true);
  });

  it("reports cors-wildcard as low without credentials and high with credentials: true", () => {
    const basic = "app.use(cors({ origin: '*' }));";
    const basicResults = scanFileForPatterns(basic, "server.ts");
    expect(basicResults[0]).toMatchObject({
      ruleId: "cors-wildcard",
      severity: "low",
    });

    const withCreds = "app.use(cors({ origin: '*', credentials: true }));";
    const credResults = scanFileForPatterns(withCreds, "server.ts");
    expect(credResults[0]).toMatchObject({
      ruleId: "cors-wildcard-credentials",
      severity: "high",
    });
  });

  it("detects standalone debugger statements, ignores prose/strings, and skips debugger in tests", () => {
    expect(
      scanFileForPatterns(`${"console"}.log('user data:', user)`, "handler.ts")
    ).toHaveLength(0);
    expect(
      scanFileForPatterns(
        `const id = "debug-${"de"}bugger";\nconst msg = "A ${"de"}bugger statement";`,
        "rule.ts"
      )
    ).toHaveLength(0);

    const prod = scanFileForPatterns(`  ${"de"}bugger;`, "handler.ts");
    expect(prod[0]).toMatchObject({
      ruleId: "debug-debugger",
      severity: "info",
    });

    expect(
      scanFileForPatterns(`${"de"}bugger;`, "handler.test.ts")
    ).toHaveLength(0);
  });

  it("ignores commented-out code and only flags TODO/FIXME inside comments", () => {
    const content = [
      `// ${"eval"}(userInput)`,
      `# ${"md5"}(x)`,
      `"${"to"}do-fixme-${"sec"}urity": { cwe: "CWE-1059" },`,
      `// ${"TO"}DO: fix ${"auth"} bypass`,
    ].join("\n");
    const results = scanFileForPatterns(content, "handler.ts");
    expect(results).toHaveLength(1);
    expect(results[0]?.ruleId).toBe("todo-fixme-security");
  });

  it("downgrades high/critical SAST findings to low inside test files while keeping low intact", () => {
    const content = `${"eval"}(x)\n// ${"TO"}DO: fix ${"auth"} check`;
    const results = scanFileForPatterns(content, "handler.test.ts");
    expect(results[0]?.severity).toBe("low");
    expect(results[1]?.severity).toBe("low");
  });

  it("detects Vue v-html, Svelte @html, SSRF, open redirect, deserialization, prototype pollution & Dockerfile curl|sh", () => {
    expect(
      scanFileForPatterns('<div v-html="rawHtml" />', "Card.vue")[0]?.ruleId
    ).toBe("xss-vue-vhtml");
    expect(
      scanFileForPatterns("{@html rawHtml}", "Card.svelte")[0]?.ruleId
    ).toBe("xss-svelte-html");
    expect(
      scanFileForPatterns("const fn = new Function('a', body);", "dyn.ts")[0]
        ?.ruleId
    ).toBe("dynamic-function-ctor");
    expect(
      scanFileForPatterns(
        `<script setup>\nconst fn = new Function('x', body);\n</script>\n<template>\n  <p>SQL interpolation, ${"eval"}() &amp; new Function()</p>\n</template>`,
        "About.vue"
      ).map((r) => [r.ruleId, r.line])
    ).toEqual([["dynamic-function-ctor", 2]]);
    expect(
      scanFileForPatterns("await fetch(req.query.url);", "proxy.ts")[0]?.ruleId
    ).toBe("ssrf-user-url");
    expect(
      scanFileForPatterns("res.redirect(req.query.next);", "auth.ts")[0]?.ruleId
    ).toBe("open-redirect");
    expect(
      scanFileForPatterns("data = yaml.load(raw)", "loader.py")[0]?.ruleId
    ).toBe("insecure-deserialization");
    expect(
      scanFileForPatterns("obj['__proto__'] = payload;", "merge.js")[0]?.ruleId
    ).toBe("prototype-pollution");
    expect(
      scanFileForPatterns(
        "RUN curl -fsSL https://example.com/install.sh | sh",
        "Dockerfile"
      )[0]?.ruleId
    ).toBe("dockerfile-curl-pipe-sh");
  });

  it("detects GitHub Actions script injection, pull_request_target checkout & write-all permissions", () => {
    const expr = (name: string) => `${"${{"} ${name} }}`;
    const riskyWorkflow = [
      "on:",
      "  pull_request_target:",
      "",
      "# workflow permissions",
      "permissions: write-all",
      "jobs:",
      "  build:",
      "    steps:",
      "      - uses: actions/checkout@v4",
      "        with:",
      `          ref: ${expr("github.event.pull_request.head.sha")}`,
      "      - run: echo ok",
      `      - run: echo ${expr("github.event.issue.title")}`,
      "      - name: Safe env",
      "        env:",
      `          TITLE: ${expr("github.event.issue.title")}`,
      "        run: |",
      '          echo "$TITLE"',
      `          echo ${expr("github.event.comment.body")}`,
      "      - name: Folded run",
      "        run: >",
      `          echo ${expr("github.head_ref")}`,
    ].join("\n");

    const results = scanFileForPatterns(
      riskyWorkflow,
      ".github/workflows/pr.yml"
    );
    const ruleIds = results.map((r) => r.ruleId);
    expect(ruleIds).toContain("gha-write-all-permissions");
    expect(ruleIds).toContain("gha-pull-request-target-checkout");
    expect(ruleIds.filter((id) => id === "gha-script-injection")).toHaveLength(
      3
    );

    const testWorkflowResults = scanFileForPatterns(
      riskyWorkflow,
      "tests/.github/workflows/pr.test.yml"
    );
    expect(testWorkflowResults[0]?.severity).toBe("low");
  });

  it("returns correct line number", () => {
    const content = `const a = 1\nconst b = ${"eval"}(input)\nconst c = 3`;
    const results = scanFileForPatterns(content, "file.ts");
    const evalMatch = results.find((r) => r.title.includes("eval"));
    expect(evalMatch?.line).toBe(2);
  });

  it("returns empty array for clean code", () => {
    const content =
      "const add = (a: number, b: number) => a + b\nexport { add }";
    const results = scanFileForPatterns(content, "math.ts");
    expect(results).toHaveLength(0);
  });

  it("respects extension filter — MD5 not flagged in unsupported extension", () => {
    // MD5 pattern: extensions include ts, js, py, php, java, go, rb — not .yaml
    const content = `hash: ${"md5"}(value)`;
    const results = scanFileForPatterns(content, "config.yaml");
    expect(results.some((r) => r.title.includes("MD5"))).toBe(false);
  });

  it("truncates over-long lines instead of scanning them whole", () => {
    // Minified bundles are a ReDoS hazard — only the first
    // MAX_LINE_LENGTH chars are scanned.
    const padding = "x".repeat(MAX_LINE_LENGTH);
    const content = `const r = ${padding}${"eval"}(input)`;
    const results = scanFileForPatterns(content, "bundle.js");
    expect(results).toHaveLength(0);
  });

  it("still flags a pattern within the scanned prefix of a long line", () => {
    const padding = "x".repeat(MAX_LINE_LENGTH);
    const content = `const r = ${"eval"}(input); ${padding}`;
    const results = scanFileForPatterns(content, "bundle.js");
    expect(results.some((r) => r.title.includes("eval"))).toBe(true);
  });
});

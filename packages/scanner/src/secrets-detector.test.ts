import { describe, expect, it } from "vitest";
import { scanFileForSecrets, shannonEntropy } from "./secrets-detector";

describe("scanFileForSecrets", () => {
  it("returns null for low-entropy secret assignment and deduplicates same-line matches", () => {
    const lowEntropyContent = 'const API_KEY = "a1b1c1d1e1f1a1b1";';
    const lowEntropyResults = scanFileForSecrets(
      lowEntropyContent,
      "config.ts"
    );
    expect(
      lowEntropyResults.some((r) => r.ruleId === "high-entropy-secret")
    ).toBe(false);

    const dupContent = `const k1 = "${"AKIA"}ZQ3WVBFGHI3JKLMN"; const k2 = "${"AKIA"}ZQ3WVBFGHI3JKLMN";`;
    const dupResults = scanFileForSecrets(dupContent, "config.ts");
    const awsResults = dupResults.filter((r) => r.title.includes("AWS"));
    expect(awsResults).toHaveLength(1);
  });

  it("detects AWS access key", () => {
    // Valid 20-char AWS key that doesn't trigger false-positive filter
    const content = `const key = "${"AKIA"}ZQ3WVBFGHI3JKLMN"`;
    const results = scanFileForSecrets(content, "config.ts");
    expect(results).toHaveLength(1);
    expect(results[0]?.severity).toBe("critical");
    expect(results[0]?.title).toContain("AWS Access Key");
  });

  it("detects OpenAI API key", () => {
    const content = `const key = "sk-${"aBcDeFgHiJkLmNoPqRsTuVwXyZ12345678"}"`;
    const results = scanFileForSecrets(content, "config.ts");
    expect(results.some((r) => r.title.includes("OpenAI"))).toBe(true);
  });

  it("detects GitHub Personal Access Token", () => {
    const content = `const token = "${"ghp_"}A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R8"`;
    const results = scanFileForSecrets(content, "config.ts");
    expect(results.some((r) => r.title.includes("GitHub"))).toBe(true);
    expect(results[0]?.severity).toBe("critical");
  });

  it("detects PEM private key", () => {
    const content = `-----BEGIN RSA ${"PRIVATE"} KEY-----\nMIIEo...\n-----END RSA PRIVATE KEY-----`;
    const results = scanFileForSecrets(content, "key.pem");
    expect(results.some((r) => r.title.includes("PEM"))).toBe(true);
    expect(results[0]?.severity).toBe("critical");
  });

  it("detects database connection string with credentials", () => {
    const content = `const url = "${"postgres"}://admin:s3cr3tpwd@db.prod.acme.io/mydb"`;
    const results = scanFileForSecrets(content, "db.ts");
    expect(results.some((r) => r.title.includes("Database"))).toBe(true);
  });

  it("filters false positives containing 'EXAMPLE'", () => {
    // 'AKIAIOSFODNN7EXAMPLE' contains 'EXAMPLE' → triggers false-positive filter
    const content = 'const key = "AKIAIOSFODNN7EXAMPLE"';
    const results = scanFileForSecrets(content, "config.ts");
    expect(results).toHaveLength(0);
  });

  it("filters false positives containing 'test'", () => {
    const content = 'const key = "sk-testaBcDeFgHiJkLmNoPqRsTuVwXyZ12345"';
    const results = scanFileForSecrets(content, "config.ts");
    expect(results).toHaveLength(0);
  });

  it("detects secrets inside // comment lines and flags inComment", () => {
    const content = `// const key = "${"AKIA"}ZQ3WVBFGHI3JKLMN"`;
    const results = scanFileForSecrets(content, "config.ts");
    expect(results.some((r) => r.title.includes("AWS Access Key"))).toBe(true);
    expect(results.every((r) => r.inComment)).toBe(true);
  });

  it("detects secrets inside # comment lines and flags inComment", () => {
    const content = `# STRIPE_KEY=sk_${"live"}_aBcDeFgHiJkLmNoPqRsTuVwXy`;
    const results = scanFileForSecrets(content, ".env");
    expect(results.some((r) => r.title.includes("Stripe"))).toBe(true);
    expect(results.every((r) => r.inComment)).toBe(true);
  });

  it("flags non-comment secrets with inComment false", () => {
    const content = `const key = "${"AKIA"}ZQ3WVBFGHI3JKLMN"`;
    const results = scanFileForSecrets(content, "config.ts");
    expect(results).toHaveLength(1);
    expect(results[0]?.inComment).toBe(false);
  });

  it("detects a secret at the start of a long line", () => {
    const padding = "x".repeat(2001);
    const content = `${"AKIA"}ZQ3WVBFGHI3JKLMN ${padding}`;
    const results = scanFileForSecrets(content, "config.ts");
    expect(results).toHaveLength(1);
    expect(results[0]?.title).toContain("AWS Access Key");
  });

  it("detects a secret within the 10 000-char scan window", () => {
    const padding = "x".repeat(2001);
    const content = `${padding} ${"AKIA"}ZQ3WVBFGHI3JKLMN`;
    const results = scanFileForSecrets(content, "config.ts");
    expect(results).toHaveLength(1);
    expect(results[0]?.title).toContain("AWS Access Key");
  });

  it("returns the correct line number", () => {
    const content = `const name = "Alice"\nconst token = "${"ghp_"}A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R8"\nconst age = 30`;
    const results = scanFileForSecrets(content, "user.ts");
    expect(results[0]?.line).toBe(2);
  });

  it("returns empty array for clean content", () => {
    const content =
      'const name = "Alice"\nconst greeting = "hello world"\nexport { name }';
    const results = scanFileForSecrets(content, "app.ts");
    expect(results).toHaveLength(0);
  });

  it("deduplicates findings on the same line", () => {
    // Two AWS keys on the same line would be deduplicated by the same pattern+line key
    const content = `export const KEY = "${"AKIA"}ZQ3WVBFGHI3JKLMN"`;
    const results = scanFileForSecrets(content, "keys.ts");
    const awsFindings = results.filter((r) => r.title.includes("AWS"));
    expect(awsFindings).toHaveLength(1);
  });

  it("omits a generic connection string finding entirely in a test file", () => {
    const content = `const url = "${"postgres"}://user:pass@localhost:5432/trespass"`;
    const results = scanFileForSecrets(
      content,
      "packages/db/src/index.test.ts"
    );
    const dbFinding = results.find((r) => r.title.includes("Database"));
    expect(dbFinding).toBeUndefined();
  });

  it("keeps the critical connection string severity in a production file", () => {
    const content = `const url = "${"postgres"}://user:pass@localhost:5432/trespass"`;
    const results = scanFileForSecrets(content, "src/config.ts");
    const dbFinding = results.find((r) => r.title.includes("Database"));
    expect(dbFinding?.severity).toBe("critical");
    expect(dbFinding?.description).not.toContain("detected in a test file");
  });

  it("omits a generic secret finding entirely in a test file", () => {
    const content = 'const GITHUB_CLIENT_SECRET = "gh-client-secret"';
    const results = scanFileForSecrets(content, "tests/functional/foo.test.ts");
    expect(
      results.find((r) => r.title.includes("Generic Secret"))
    ).toBeUndefined();
  });

  it("keeps the high generic secret severity in a production file", () => {
    const content = 'const GITHUB_CLIENT_SECRET = "gh-client-secret"';
    const results = scanFileForSecrets(content, "src/config.ts");
    const secretFinding = results.find((r) =>
      r.title.includes("Generic Secret")
    );
    expect(secretFinding?.severity).toBe("high");
  });

  it("reports a non-generic secret as low in a test file", () => {
    const content = `const token = "ghp_${"a".repeat(36)}"`;
    const results = scanFileForSecrets(content, "src/foo.test.ts");
    const githubFinding = results.find((r) => r.title.includes("GitHub"));
    expect(githubFinding?.severity).toBe("low");
    expect(githubFinding?.description).toContain("detected in a test file");
  });

  it("returns no findings for a generic secret in a test file", () => {
    const content = 'const GITHUB_CLIENT_SECRET = "gh-client-secret"';
    const results = scanFileForSecrets(
      content,
      "packages/auth/src/index.test.ts"
    );
    expect(results).toHaveLength(0);
  });

  it("detects modern AI, registry, cloud, and messaging vendor tokens", () => {
    const lines = [
      `const gh = "${"github_pat_"}11ABCDEFG0123456789_abcdefg1234567890XYZ"`,
      `const oai = "${"sk-proj-"}A1B2C3D4E5F6G7H8I9J0K1L2M3N4"`,
      `const supa = "${"sbp_"}${"a1b2c3d4e5".repeat(4)}"`,
      `const hf = "${"hf_"}A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6"`,
      `const groq = "${"gsk_"}A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6"`,
      `const npm = "${"npm_"}${"A1B2C3D4E5F6".repeat(3)}"`,
      `const pypi = "${"pypi-"}AgEIcHlwaS5vcmc_${"A1B2C3D4E5".repeat(3)}"`,
      `const resend = "${"re_"}A1B2C3D4E5F6G7H8I9J0K1L2M3N4"`,
      `const vercel = "${"vcp_"}A1B2C3D4E5F6G7H8I9J0K1L2M3N4"`,
      `const discord = "${"M"}Tk4NjQ1MjM4OTAxMjM0NTY3OA.${"AbCdEf"}.${"A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P"}"`,
    ].join("\n");

    const results = scanFileForSecrets(lines, "src/env.ts");
    const ids = results.map((r) => r.ruleId);

    expect(ids).toEqual(
      expect.arrayContaining([
        "github-fine-grained-pat",
        "openai-project-key",
        "supabase-secret-key",
        "huggingface-token",
        "groq-api-key",
        "npm-token",
        "pypi-token",
        "resend-api-key",
        "vercel-token",
        "discord-bot-token",
      ])
    );
  });

  it("detects Neon, Fly.io, GitLab, SendGrid, Linear, and GCP Service Account credentials", () => {
    const lines = [
      `const neon = "${"napi_"}${"a1b2c3d4e5".repeat(4)}"`,
      `const fly = "${"fo1_"}${"A1B2C3D4E5".repeat(3)}abcdef"`,
      `const gitlab = "${"glpat-"}A1B2C3D4E5F6G7H8I9J0"`,
      `const sg = "${"SG."}A1B2C3D4E5F6G7H8I9J0.${"A1B2C3D4E5F6G7H8I9J0A1B2C3D4E5F6"}"`,
      `const lin = "${"lin_api_"}${"A1B2C3D4E5".repeat(3)}"`,
      `{"private_key": "-----BEGIN RSA ${"PRIVATE"} KEY-----\\nMIIE"}`,
    ].join("\n");

    const results = scanFileForSecrets(lines, "src/deploy.ts");
    const ids = results.map((r) => r.ruleId);

    expect(ids).toEqual(
      expect.arrayContaining([
        "neon-api-key",
        "fly-api-token",
        "gitlab-pat",
        "sendgrid-api-key",
        "linear-api-key",
        "gcp-service-account-key",
      ])
    );
  });

  it("ignores Vue/HTML prop bindings like :contains-secret or data-secret attributes", () => {
    const template = [
      '<PublishIssueDialog :contains-secret="issueRevealsSecret" />',
      '<div data-secret="publicFlagName" data-password="fieldLabel" />',
    ].join("\n");
    expect(
      scanFileForSecrets(template, "apps/web/app/pages/scans/[id].vue")
    ).toEqual([]);
  });
});

describe("shannonEntropy and contextual entropy detection", () => {
  it("computes 0 for empty string, low for repetition, and >= 4.2 for high-entropy secrets", () => {
    expect(shannonEntropy("")).toBe(0);
    expect(shannonEntropy("aaaaaaaaaaaa")).toBe(0);
    expect(
      shannonEntropy("q8Z9mK2xLp7vR4nW6yB3cH5tJ0fD")
    ).toBeGreaterThanOrEqual(4.2);
  });

  it("flags high-entropy literals assigned to sensitive variable names", () => {
    const content = 'const auth_token = "q8Z9mK2xLp7vR4nW6yB3cH5tJ0fD"';
    const results = scanFileForSecrets(content, "src/client.ts");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      ruleId: "high-entropy-secret",
      severity: "medium",
    });
  });

  it("ignores low-entropy literals, UUIDs, pure letters, and placeholders", () => {
    const content = [
      'const auth_token = "aaaaaaaaaaaaaaaaaaaaaaaaaaaa"',
      'const auth_key = "123e4567-e89b-12d3-a456-426614174000"',
      'const signing_key = "abcdefghijklmnopqrstuvwxyzAB"',
      'const bearer_value = "placeholder_q8Z9mK2xLp7vR4nW6yB3"',
      'const private_path = "/var/lib/certs/private99_key_value"',
    ].join("\n");
    const results = scanFileForSecrets(content, "src/client.ts");
    expect(results).toHaveLength(0);
  });

  it("skips contextual entropy detection inside test files", () => {
    const content = 'const auth_token = "q8Z9mK2xLp7vR4nW6yB3cH5tJ0fD"';
    const results = scanFileForSecrets(content, "src/client.test.ts");
    expect(results).toHaveLength(0);
  });
});

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@server": resolve(__dirname, "../apps/server/src"),
    },
  },
  test: {
    globals: true,
    environment: "node",
    env: {
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
      BETTER_AUTH_SECRET: "test-secret-exactly-32-chars-123",
      BETTER_AUTH_URL: "http://localhost:3000",
      CORS_ORIGIN: "http://localhost:3001",
      GITHUB_CLIENT_ID: "test-client-id",
      GITHUB_CLIENT_SECRET: "test-client-secret",
      SECRET_ENCRYPTION_KEY: "a".repeat(64),
      NODE_ENV: "test",
    },
    coverage: {
      provider: "v8",
      allowExternal: true,
      include: ["**/apps/server/src/**"],
      reporter: ["text", "html", "json-summary"],
      thresholds: {
        // Phase 5 target: apps/server/src is fully exercised. Functions are
        // 100% everywhere. Lines/statements/branches are pinned to the exact
        // aggregate this suite currently achieves (verify with `pnpm test`
        // before raising these — never lower them to make CI pass).
        //
        // Vitest's `perFile` + per-glob thresholds both still additionally
        // enforce the *global* number on every matched file (see vitest's
        // coverage docs), so per-file overrides can't carve out exceptions
        // from a blanket 100% — hence a single aggregate floor instead. The
        // handful of points below account for the entire shortfall from a
        // literal 100%, and every one is a genuinely unreachable defensive
        // branch, not a gap we chose not to close:
        //   - routes/scans.ts:166 and routes/secrets.ts:50 —
        //     `parsed.error.issues[0]?.message ?? "..."`: a failed Zod
        //     safeParse always populates at least one issue.
        //   - services/scanner/index.ts:63 —
        //     `path.split(".").pop()?.toLowerCase() ?? ""`: `.split()` never
        //     returns an empty array, so `.pop()` is never nullish.
        //   - services/scanner/deps-auditor.ts:114,151,208 — regex capture
        //     groups that are always populated on a successful match, an
        //     array index always in bounds, and a map key always registered
        //     by the same function before the lookup runs.
        //   - services/scanner/llm-reviewer.ts:303 — array index always in
        //     bounds given the loop's own condition.
        //   - services/scanner/sast-patterns.ts:242-243 and
        //     services/scanner/secrets-detector.ts:248-249 — a dedupe guard
        //     that can't trigger because no two entries in either pattern
        //     list share the same id/name.
        //
        // Re-pinned on the Vitest 3 -> 4 upgrade (2026-12-22): v4's AST-aware
        // coverage remapping counts inline callbacks such as
        // `.catch(() => null)` as functions and splits branches differently,
        // so the same code measures lower. No source or test lost coverage;
        // these are the v4 numbers of the suite that scored 99.71 / 100 /
        // 99.71 / 95.55 under v3.
        // Updated from 93.79 -> 93.75 after moving 4 covered inline branches
        // from apps/server/src/services/scanner/index.ts into
        // @trespass/scanner/deps (denominator 532 -> 528, same 33 uncovered).
        lines: 99.36,
        functions: 95.39,
        statements: 98.87,
        branches: 93.75,
      },
    },
  },
});

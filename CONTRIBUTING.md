# Contributing to Trespass

Thank you for helping make **Trespass** more accurate, faster, and safer. Trespass is an open-source application security scanner for GitHub repositories and local codebases.

## Prerequisites

- **Node.js** `>= 24`
- **pnpm** `11.5+` (`corepack enable`)
- **Docker** (for local PostgreSQL)

## Local Setup

```bash
git clone https://github.com/carvalhocaio/trespass.git
cd trespass
pnpm install
cp .env.example .env
docker compose up -d
pnpm db:push
pnpm dev
```

Fill in `BETTER_AUTH_SECRET`, `SECRET_ENCRYPTION_KEY`, `GITHUB_CLIENT_ID`, and `GITHUB_CLIENT_SECRET` in `.env` (use a local GitHub OAuth App with callback `http://localhost:3000/api/auth/callback/github`).

The unified app runs on `http://localhost:3000` (Nuxt frontend + Nitro `/api` gateway to Hono).

## Monorepo Map

| Package / App | Purpose |
| --- | --- |
| `apps/web` | Nuxt 4 UI (`Obsidian + Washi` design system) & Nitro API gateway |
| `apps/server` | Hono API, durable scan queue, SSE stream & LLM reviewer |
| `packages/scanner` | Pure zero-dependency detectors (secrets, SAST, AI/MCP, OSV/CVSS, SARIF 2.1.0, CWE/OWASP metadata) |
| `packages/cli` | Standalone `trespass` CLI (`pretty`, `json`, `sarif`) |
| `packages/auth` | Better-Auth configuration (GitHub OAuth) |
| `packages/db` | Drizzle ORM schema & PostgreSQL client |
| `packages/crypto` | AES-256-GCM encryption for user PATs & LLM keys |
| `packages/github` | GitHub REST & tarball archive ingestion |

## Adding or Refining a Detection Rule

Security credibility depends on **high signal and low false positives**. Every rule change must follow this checklist:

1. **Detector**: Add or update the pattern in `packages/scanner/src/sast-patterns.ts`, `secrets-detector.ts`, or `ai-security.ts`.
   - Keep regular expressions linear-time (avoid nested quantifiers / ReDoS).
   - Respect comment filtering and test-file severity attenuation.
2. **Taxonomy**: Register the `ruleId` in `packages/scanner/src/rule-metadata.ts` with its `cwe`, `owasp`, and `confidence` (`high | medium | low`).
3. **Tests (required)**: Add both **true-positive** and **false-positive** test cases in `packages/scanner/src/*.test.ts` (and `tests/security/detector-coverage.test.ts` when applicable).
   - `@trespass/scanner` enforces **99%+ line**, **100% function**, and **94%+ branch** coverage.
4. **Verify**:
   ```bash
   pnpm --filter @trespass/scanner test
   ```

## Quality Gates

Before opening a Pull Request, all workspace checks must pass:

```bash
pnpm check        # Ultracite / Biome lint & format
pnpm check-types  # TypeScript across all packages & Nuxt
pnpm test         # Full Vitest suite + coverage thresholds
pnpm build        # CLI, server & Nuxt production build
pnpm test:e2e     # Playwright browser E2E suite (runs against built web server)
```

## Commit Convention

We follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `chore:`, `test:`, `refactor:`).

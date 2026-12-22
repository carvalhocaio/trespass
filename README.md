# Trespass

> Open-source application security scanner for GitHub repositories and local codebases — secrets & entropy detection, lockfile CVE auditing, SAST, AI/MCP security, and optional grounded LLM review.

**Live instance:** https://trespass-sec.fly.dev

---

## Analysis Layers

Trespass downloads a repository archive in a single GitHub API call and runs five deterministic + AI analysis layers:

1. **Secrets & Entropy Detection (`33 patterns + Shannon entropy`)** — matches vendor credentials (AWS, GitHub, OpenAI, Anthropic, Stripe, Supabase, Neon, Fly.io, GitLab, SendGrid, Linear, GCP, npm, PyPI, Slack, Discord, Twilio, PEM keys, DB URLs) and contextual high-entropy assignments (`≥ 4.2 bits/char`), including inside comments, while attenuating test files.
2. **Dependency & Lockfile Auditing (`OSV.dev + CVSS v3/v4`)** — parses `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `package.json`, `uv.lock`, `poetry.lock`, `pyproject.toml`, `requirements.txt`, `go.mod`, and `Cargo.lock` and queries OSV.dev in batches.
3. **SAST, Container & CI/CD Security (`25 rules · CWE / OWASP`)** — static analysis across TypeScript, JavaScript, Vue, Svelte, HTML, Python, Go, Ruby, PHP, Java, Dockerfiles, and GitHub Actions workflows (SQL interpolation, `eval()`/`new Function()`, command injection, XSS, SSRF, open redirect, insecure deserialization, prototype pollution, weak crypto, CORS/TLS, `curl|sh`, `pull_request_target` & script injection) with comment filtering and test-file attenuation.
4. **AI, Agents & MCP Security (`9 rules · zero API key`)** — detects prompt-injection template interpolation, dynamic tool selection, unsafe LLM output execution, permissive agent bypass flags, and risky `mcp.json` / `claude_desktop_config.json` configs.
5. **Grounded LLM Code Review _(optional)_** — opt-in per scan using your encrypted OpenAI, Anthropic, or Google Gemini key (up to 30 prioritized files, 5 concurrent, 3-minute cap) with prompt-injection delimiting and line/snippet grounding.

---

## Key Capabilities

- **Zero-PAT Public Sync** — sign in with GitHub OAuth to sync and scan public repositories immediately; optionally store an AES-256-GCM encrypted PAT in Settings for private repos.
- **Persistent Triage & Scan Diffs** — line-independent SHA-256 fingerprints preserve `false_positive`, `acknowledged`, and `accepted_risk` decisions across scans and highlight `+new` / `✓fixed` findings.
- **Repo-Level Policy (`.trespass.yml`)** — configure `ignore_paths`, `ignore_rules`, `min_severity`, and inline `trespass-ignore` comments.
- **Durable Queue & Real-Time SSE** — Postgres-backed scan queue (`MAX_CONCURRENT_SCANS = 2`) with startup recovery and live SSE progress streaming (`polling` fallback).
- **Portfolio Posture & SARIF 2.1.0** — cross-repository posture breakdown on `/dashboard` plus SARIF 2.1.0 export with `CWE` / `OWASP` tags and secret redaction.
- **Standalone CLI & GitHub Action** — run the exact same scanner locally or in CI.
- **Obsidian + Washi UI & Sentry Observability** — Nuxt 4 dark/light theme with optional sanitized Sentry error tracking.

---

## Local Setup (Unified Single Port)

### Prerequisites

- **Node.js** `>= 24`
- **pnpm** `11.5+` (`corepack enable`)
- **Docker** (for local PostgreSQL)
- A GitHub OAuth App (`http://localhost:3000/api/auth/callback/github`)

### Quick Start

```bash
git clone https://github.com/carvalhocaio/trespass.git
cd trespass
pnpm install
cp .env.example .env
docker compose up -d
pnpm db:push
pnpm dev
```

Everything runs on **`http://localhost:3000`** (Nuxt 4 frontend + Nitro `/api` gateway embedding the Hono server).

---

## Configuration (`.env`)

| Variable | Description | Required |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string (local Docker defaults to `:5433`) | Yes |
| `NUXT_PUBLIC_SERVER_URL` | Public app/API URL (`http://localhost:3000` in dev) | Yes |
| `BETTER_AUTH_URL` | Public auth base URL (`http://localhost:3000` in dev) | Yes |
| `CORS_ORIGIN` | Allowed origin (`http://localhost:3000` in dev) | Yes |
| `BETTER_AUTH_SECRET` | 32+ char session signing secret | Yes |
| `SECRET_ENCRYPTION_KEY` | 64 hex chars (32 bytes) for AES-256-GCM at-rest encryption | Yes |
| `GITHUB_CLIENT_ID` | GitHub OAuth App Client ID | Yes |
| `GITHUB_CLIENT_SECRET` | GitHub OAuth App Client Secret | Yes |
| `SENTRY_DSN` | Server Sentry DSN (optional; unset disables error reporting) | No |
| `NUXT_PUBLIC_SENTRY_DSN` | Client Sentry DSN (optional; lazy-loaded only when set) | No |
| `SCAN_STUCK_THRESHOLD_MINUTES` | Orphaned scan recovery timeout in minutes (default: `30`) | No |

Generate secrets:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## CLI & GitHub Action

### CLI (`@trespass/cli`)

```bash
pnpm --filter @trespass/cli build
node packages/cli/dist/bin.mjs scan . --format pretty
node packages/cli/dist/bin.mjs scan . --format sarif --output results.sarif --fail-on high
```

### GitHub Action (`action.yml`)

```yaml
- uses: carvalhocaio/trespass@v1
  with:
    path: "."
    sarif-file: trespass.sarif
    fail-on: high
    upload-sarif: "true"
```

---

## Project Structure

```
trespass/
├── apps/
│   ├── web/              # Nuxt 4 UI + Nitro API gateway & /health, /ready routes
│   └── server/           # Hono API, durable scan queue, SSE & LLM reviewer
├── packages/
│   ├── auth/             # Better-Auth (GitHub OAuth)
│   ├── cli/              # Standalone `trespass` CLI
│   ├── crypto/           # AES-256-GCM encryption
│   ├── db/               # Drizzle ORM schema & PostgreSQL client
│   ├── env/              # Zod-validated server & web env
│   ├── github/           # GitHub REST & tarball archive ingestion
│   └── scanner/          # Zero-dependency detectors, OSV/CVSS, SARIF 2.1.0, CWE/OWASP
├── e2e/                  # Playwright browser E2E suite
├── tests/                # Vitest unit, functional, integration, security & regression suites
├── action.yml            # Composite GitHub Action
├── Dockerfile            # Multi-stage production image (Fly.io)
└── fly.toml              # Fly.io deployment config (trespass-sec)
```

---

## Scripts & Quality Gates

| Command | Description |
|---|---|
| `pnpm dev` | Start unified Nuxt + Hono dev server on `:3000` |
| `pnpm build` | Build CLI, server, and Nuxt production bundle |
| `pnpm check` | Ultracite / Biome lint & format check |
| `pnpm fix` | Ultracite / Biome autofix |
| `pnpm check-types` | TypeScript + `nuxt typecheck` across all workspaces |
| `pnpm test` | Full Vitest suite (608 tests across 58 files + coverage thresholds) |
| `pnpm test:e2e` | Playwright Chromium E2E suite (11 tests against production build) |
| `pnpm db:push` | Push Drizzle schema to PostgreSQL |

See [CONTRIBUTING.md](./CONTRIBUTING.md) for rule contribution guidelines, [SECURITY.md](./SECURITY.md) for private vulnerability reporting, and [LICENSE](./LICENSE) (MIT).

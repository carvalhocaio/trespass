<script setup lang="ts">
import {
  Bug,
  ExternalLink,
  GitPullRequest,
  ShieldPlus,
  Terminal,
} from "lucide-vue-next";

useHead({ title: "Contributing — Trespass" });

const repoUrl = "https://github.com/carvalhocaio/trespass";
</script>

<template>
  <div class="container mx-auto px-4 py-8 max-w-5xl">
    <div class="mb-10 border-b border-border pb-6">
      <p class="font-mono text-xs text-primary mb-2">~/contributing</p>
      <h1
        class="font-display text-3xl font-bold tracking-tight text-foreground"
      >
        Contributing to Trespass
      </h1>
      <p class="text-sm text-muted-foreground mt-2 leading-relaxed">
        Trespass is open-source software. Contributions that improve detection
        precision, eliminate false positives, or harden the platform are welcome
        — every rule ships with CWE/OWASP metadata and negative test cases.
      </p>
    </div>

    <div class="grid gap-5">
      <!-- Local Development Setup -->
      <div class="rounded-sm border border-border bg-card p-6">
        <div class="flex items-center gap-3 mb-4">
          <div
            class="flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-background"
          >
            <Terminal class="h-4 w-4 text-primary" />
          </div>
          <div class="flex items-center gap-2">
            <h2 class="font-mono font-semibold text-foreground">
              Local Development Setup
            </h2>
            <Badge variant="outline" class="rounded-sm font-mono text-[11px]">
              Node 24 · pnpm 11 · Docker
            </Badge>
          </div>
        </div>
        <p class="text-sm text-muted-foreground mb-4 leading-relaxed">
          Bootstrap the full monorepo (Nuxt 4 UI, Nitro API gateway, Hono
          server, and PostgreSQL) on a single local port:
        </p>
        <pre
          class="rounded-sm border border-border bg-background p-4 font-mono text-xs text-foreground overflow-x-auto leading-relaxed"
        ><code>git clone https://github.com/carvalhocaio/trespass.git
cd trespass
pnpm install
cp .env.example .env
docker compose up -d
pnpm db:push
pnpm dev</code></pre>
      </div>

      <!-- Adding or Refining a Security Rule -->
      <div class="rounded-sm border border-border bg-card p-6">
        <div class="flex items-center gap-3 mb-4">
          <div
            class="flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-background"
          >
            <ShieldPlus class="h-4 w-4 text-[var(--sev-high)]" />
          </div>
          <div class="flex items-center gap-2">
            <h2 class="font-mono font-semibold text-foreground">
              Adding or Refining a Detection Rule
            </h2>
            <Badge variant="outline" class="rounded-sm font-mono text-[11px]">
              @trespass/scanner
            </Badge>
          </div>
        </div>
        <p class="text-sm text-muted-foreground mb-4 leading-relaxed">
          All static detectors are pure, zero-dependency modules shared across
          the web scanner, CLI, and GitHub Action:
        </p>
        <ol class="space-y-2 text-xs font-mono text-muted-foreground">
          <li class="flex items-start gap-2">
            <span class="text-primary">01.</span>
            <span>
              Add or refine the linear-time pattern in
              <code class="text-foreground"
                >packages/scanner/src/sast-patterns.ts</code
              >, <code class="text-foreground">secrets-detector.ts</code>, or
              <code class="text-foreground">ai-security.ts</code>.
            </span>
          </li>
          <li class="flex items-start gap-2">
            <span class="text-primary">02.</span>
            <span>
              Register <code class="text-foreground">cwe</code>,
              <code class="text-foreground">owasp</code>, and
              <code class="text-foreground">confidence</code>
              in
              <code class="text-foreground"
                >packages/scanner/src/rule-metadata.ts</code
              >
              for SARIF 2.1.0 and UI badges.
            </span>
          </li>
          <li class="flex items-start gap-2">
            <span class="text-primary">03.</span>
            <span>
              Write both <strong>true-positive</strong> and
              <strong>false-positive</strong>
              unit tests (<code class="text-foreground">@trespass/scanner</code>
              enforces 99%+ line and 100% function coverage).
            </span>
          </li>
          <li class="flex items-start gap-2">
            <span class="text-primary">04.</span>
            <span>
              Verify with
              <code class="text-foreground"
                >pnpm --filter @trespass/scanner test</code
              >.
            </span>
          </li>
        </ol>
      </div>

      <!-- False Positives & Security Disclosure -->
      <div class="rounded-sm border border-border bg-card p-6">
        <div class="flex items-center gap-3 mb-4">
          <div
            class="flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-background"
          >
            <Bug class="h-4 w-4 text-[var(--sev-medium)]" />
          </div>
          <h2 class="font-mono font-semibold text-foreground">
            False Positives &amp; Security Disclosure
          </h2>
        </div>
        <p class="text-sm text-muted-foreground mb-4 leading-relaxed">
          Spotted an inaccurate finding or want to propose a new check? Use our
          dedicated GitHub issue templates. For vulnerabilities in Trespass
          itself, always use Private Security Advisories instead of public
          issues.
        </p>
        <div class="flex flex-wrap gap-2.5 font-mono text-xs">
          <a
            :href="`${repoUrl}/issues/new?template=false_positive.yml`"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm border border-border bg-background text-foreground hover:border-primary/50 hover:text-primary transition-colors"
          >
            Report False Positive
            <ExternalLink class="h-3 w-3" />
          </a>
          <a
            :href="`${repoUrl}/issues/new?template=rule_request.yml`"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm border border-border bg-background text-foreground hover:border-primary/50 hover:text-primary transition-colors"
          >
            Propose Rule
            <ExternalLink class="h-3 w-3" />
          </a>
          <a
            :href="`${repoUrl}/security/advisories/new`"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-sm border border-border bg-background text-[var(--sev-critical)] hover:border-[var(--sev-critical)]/50 transition-colors"
          >
            Security Advisory (Private)
            <ExternalLink class="h-3 w-3" />
          </a>
        </div>
      </div>

      <!-- Quality Gates & PRs -->
      <div class="rounded-sm border border-border bg-card p-6">
        <div class="flex items-center gap-3 mb-4">
          <div
            class="flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-background"
          >
            <GitPullRequest class="h-4 w-4 text-muted-foreground" />
          </div>
          <h2 class="font-mono font-semibold text-foreground">
            Quality Gates &amp; Pull Requests
          </h2>
        </div>
        <p class="text-sm text-muted-foreground mb-4 leading-relaxed">
          All Pull Requests run CI verification across linting, type-checking,
          tests, and production builds:
        </p>
        <pre
          class="rounded-sm border border-border bg-background p-4 font-mono text-xs text-foreground overflow-x-auto leading-relaxed mb-4"
        ><code>pnpm check        # Ultracite / Biome lint &amp; format
pnpm check-types  # TypeScript + Nuxt typecheck
pnpm test         # Vitest suite + coverage thresholds
pnpm build        # CLI, server &amp; web production build
pnpm test:e2e     # Playwright browser E2E suite</code></pre>
        <div
          class="flex flex-wrap gap-4 font-mono text-xs text-muted-foreground"
        >
          <a
            :href="`${repoUrl}/blob/main/CONTRIBUTING.md`"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 hover:text-primary transition-colors"
          >
            CONTRIBUTING.md
            <ExternalLink class="h-3 w-3" />
          </a>
          <a
            :href="`${repoUrl}/blob/main/SECURITY.md`"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1 hover:text-primary transition-colors"
          >
            SECURITY.md
            <ExternalLink class="h-3 w-3" />
          </a>
        </div>
      </div>
    </div>
  </div>
</template>

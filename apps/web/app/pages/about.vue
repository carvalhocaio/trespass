<script setup lang="ts">
import { KeyRound, Package, ShieldAlert, Sparkles } from "lucide-vue-next";

useHead({ title: "About — Trespass" });
</script>

<template>
  <div class="container mx-auto px-4 py-8 max-w-5xl">
    <div class="mb-10 border-b border-border pb-6">
      <p class="font-mono text-xs text-primary mb-2">~/architecture</p>
      <h1
        class="font-display text-3xl font-bold tracking-tight text-foreground"
      >
        About Trespass
      </h1>
      <p class="text-sm text-muted-foreground mt-2 max-w-2xl leading-relaxed">
        Trespass downloads your repository archive in a single GitHub API call
        and runs four analysis layers — secrets detection, lockfile CVE auditing
        via OSV.dev, SAST &amp; prompt-injection rules, and optional LLM code
        review.
      </p>
    </div>

    <div class="grid gap-5">
      <!-- Secrets Detection -->
      <div class="rounded-sm border border-border bg-card p-6">
        <div class="flex items-center gap-3 mb-4">
          <div
            class="flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-background"
          >
            <KeyRound class="h-4 w-4 text-[var(--sev-critical)]" />
          </div>
          <div class="flex items-center gap-2">
            <h2 class="font-mono font-semibold text-foreground">
              Secrets Detection
            </h2>
            <Badge variant="outline" class="rounded-sm font-mono text-[11px]">
              17 patterns
            </Badge>
          </div>
        </div>
        <p class="text-sm text-muted-foreground mb-4 leading-relaxed">
          Matches hardcoded credentials, including secrets inside code comments,
          while ignoring placeholders and dummy values. Inside test files (<code
            class="text-foreground"
            >*.test.ts</code
          >, <code class="text-foreground">tests/</code>,
          <code class="text-foreground">__tests__/</code>,
          <code class="text-foreground">spec/</code>), generic patterns are
          skipped while vendor-specific tokens are downgraded to
          <code class="text-foreground">low</code>.
        </p>
        <ul
          class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs font-mono text-muted-foreground"
        >
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            AWS Access Key
          </li>
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            OpenAI / Anthropic / Google API Keys
          </li>
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            GitHub PAT, OAuth &amp; Actions tokens
          </li>
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            Stripe secret &amp; publishable keys
          </li>
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            Twilio &amp; Slack tokens
          </li>
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            Cloudinary URLs
          </li>
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            PEM private keys (RSA, EC, DSA, OpenSSH)
          </li>
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            Database connection strings
          </li>
        </ul>
      </div>

      <!-- SAST -->
      <div class="rounded-sm border border-border bg-card p-6">
        <div class="flex items-center gap-3 mb-4">
          <div
            class="flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-background"
          >
            <ShieldAlert class="h-4 w-4 text-[var(--sev-medium)]" />
          </div>
          <div class="flex items-center gap-2">
            <h2 class="font-mono font-semibold text-foreground">
              SAST &amp; LLM Vectors
            </h2>
            <Badge variant="outline" class="rounded-sm font-mono text-[11px]">
              16 patterns
            </Badge>
          </div>
        </div>
        <p class="text-sm text-muted-foreground mb-4 leading-relaxed">
          Static pattern analysis across TypeScript, JavaScript, Python, Go,
          Ruby, PHP, and Java.
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-mono">
          <div>
            <p
              class="text-foreground mb-1.5 uppercase tracking-wide text-[10px]"
            >
              Injection &amp; XSS
            </p>
            <ul class="space-y-1 text-muted-foreground">
              <li>
                <span class="text-primary">·</span>
                SQL concatenation &amp; eval()
              </li>
              <li>
                <span class="text-primary">·</span>
                Command execution &amp; path traversal
              </li>
              <li>
                <span class="text-primary">·</span>
                innerHTML &amp; dangerouslySetInnerHTML
              </li>
            </ul>
          </div>
          <div>
            <p
              class="text-foreground mb-1.5 uppercase tracking-wide text-[10px]"
            >
              Crypto, Auth &amp; LLM01
            </p>
            <ul class="space-y-1 text-muted-foreground">
              <li>
                <span class="text-primary">·</span>
                MD5, SHA-1, Math.random()
              </li>
              <li>
                <span class="text-primary">·</span>
                JWT alg=none, CORS *, disabled TLS
              </li>
              <li>
                <span class="text-primary">·</span>
                User input in system prompts / dynamic tools
              </li>
            </ul>
          </div>
        </div>
      </div>

      <!-- Dependency Auditing -->
      <div class="rounded-sm border border-border bg-card p-6">
        <div class="flex items-center gap-3 mb-4">
          <div
            class="flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-background"
          >
            <Package class="h-4 w-4 text-[var(--sev-high)]" />
          </div>
          <h2 class="font-mono font-semibold text-foreground">
            Dependency Auditing
          </h2>
        </div>
        <p class="text-sm text-muted-foreground mb-4 leading-relaxed">
          Queries
          <a
            href="https://osv.dev"
            target="_blank"
            rel="noopener noreferrer"
            class="text-primary underline decoration-primary/50 underline-offset-2 hover:decoration-primary"
            >OSV.dev</a
          >
          in batches and hydrates full CVE metadata &amp; CVSS v3.x scores
          across monorepo manifests and resolved lockfiles.
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-mono">
          <div>
            <p
              class="text-foreground mb-1.5 uppercase tracking-wide text-[10px]"
            >
              Supported Lockfiles &amp; Manifests
            </p>
            <ul class="space-y-1 text-muted-foreground">
              <li>
                <span class="text-primary">·</span>
                npm: pnpm-lock.yaml, package-lock.json, yarn.lock, package.json
              </li>
              <li>
                <span class="text-primary">·</span>
                Python: uv.lock, poetry.lock, pyproject.toml, requirements.txt
              </li>
              <li>
                <span class="text-primary">·</span>
                Go &amp; Rust: go.mod, Cargo.lock
              </li>
            </ul>
          </div>
          <div>
            <p
              class="text-foreground mb-1.5 uppercase tracking-wide text-[10px]"
            >
              CVSS v3 Severity Mapping
            </p>
            <ul class="space-y-1 text-muted-foreground">
              <li>
                <span class="text-[var(--sev-critical)]">·</span>
                Critical — score ≥ 9.0
              </li>
              <li>
                <span class="text-[var(--sev-high)]">·</span>
                High — score ≥ 7.0
              </li>
              <li>
                <span class="text-[var(--sev-medium)]">·</span>
                Medium — score ≥ 4.0
              </li>
              <li>
                <span class="text-[var(--sev-low)]">·</span>
                Low — score &lt; 4.0
              </li>
            </ul>
          </div>
        </div>
      </div>

      <!-- LLM Review -->
      <div class="rounded-sm border border-border bg-card p-6">
        <div class="flex items-center gap-3 mb-4">
          <div
            class="flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-background"
          >
            <Sparkles class="h-4 w-4 text-primary" />
          </div>
          <div class="flex items-center gap-2">
            <h2 class="font-mono font-semibold text-foreground">
              LLM Code Review
            </h2>
            <Badge variant="outline" class="rounded-sm font-mono text-[11px]">
              optional
            </Badge>
          </div>
        </div>
        <p class="text-sm text-muted-foreground leading-relaxed">
          Opt-in per scan using your encrypted OpenAI, Anthropic, or Google
          Gemini key. Reviews up to 30 flagged or auth-critical files (5
          concurrent, 3-minute cap) with prompt-injection delimiting around
          untrusted code.
        </p>
      </div>
    </div>
  </div>
</template>

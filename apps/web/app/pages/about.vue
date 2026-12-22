<script setup lang="ts">
import {
  Bot,
  KeyRound,
  Package,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
} from "lucide-vue-next";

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
      <p class="text-sm text-muted-foreground mt-2 leading-relaxed">
        Trespass downloads your repository archive in a single GitHub API call
        and runs five analysis layers — secrets &amp; entropy detection, SAST
        anti-patterns, AI/Agent &amp; MCP security, lockfile CVE auditing via
        OSV.dev, and optional grounded LLM review.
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
              33 patterns + entropy
            </Badge>
          </div>
        </div>
        <p class="text-sm text-muted-foreground mb-4 leading-relaxed">
          Matches hardcoded vendor credentials and contextual high-entropy
          assignments (<code class="text-foreground">≥ 4.2 bits/char</code>),
          including inside comments, while ignoring placeholders, UUIDs, and
          dummy values. Inside test files (<code class="text-foreground"
            >*.test.ts</code
          >, <code class="text-foreground">tests/</code>,
          <code class="text-foreground">__tests__/</code>,
          <code class="text-foreground">spec/</code>), generic and entropy
          checks are skipped while vendor tokens downgrade to
          <code class="text-foreground">low</code>.
        </p>
        <ul
          class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-xs font-mono text-muted-foreground"
        >
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            AWS Access Keys &amp; PEM private keys
          </li>
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            OpenAI (sk- / sk-proj-), Anthropic, Google, Groq &amp; Hugging Face
          </li>
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            GitHub classic &amp; fine-grained PATs, OAuth &amp; Actions tokens
          </li>
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            Stripe, Supabase, Neon, Fly.io, Resend, SendGrid &amp; Vercel keys
          </li>
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            GitLab, Linear, npm, PyPI, Slack, Discord &amp; Twilio tokens
          </li>
          <li class="flex items-center gap-1.5">
            <span class="text-primary">·</span>
            GCP Service Accounts, Database URLs &amp; Shannon entropy literals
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
            <h2 class="font-mono font-semibold text-foreground">SAST</h2>
            <Badge variant="outline" class="rounded-sm font-mono text-[11px]">
              25 rules · CWE / OWASP
            </Badge>
          </div>
        </div>
        <p class="text-sm text-muted-foreground mb-4 leading-relaxed">
          Deterministic static pattern analysis across TypeScript, JavaScript,
          Vue, Svelte, HTML, Python, Go, Ruby, PHP, Java, Dockerfiles, and
          GitHub Actions workflows — with comment filtering and test-file
          severity attenuation to minimize false positives.
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-mono">
          <div>
            <p
              class="text-foreground mb-1.5 uppercase tracking-wide text-[10px]"
            >
              Injection, SSRF &amp; XSS
            </p>
            <ul class="space-y-1 text-muted-foreground">
              <li>
                <span class="text-primary">·</span>
                SQL interpolation, eval() &amp; new Function()<!-- trespass-ignore: eval-usage -->
              </li>
              <li>
                <span class="text-primary">·</span>
                Command injection, path traversal &amp; SSRF
              </li>
              <li>
                <span class="text-primary">·</span>
                innerHTML, dangerouslySetInnerHTML, v-html &amp;
                &#123;@html&#125;
              </li>
            </ul>
          </div>
          <div>
            <p
              class="text-foreground mb-1.5 uppercase tracking-wide text-[10px]"
            >
              Crypto, CI/CD &amp; Supply Chain
            </p>
            <ul class="space-y-1 text-muted-foreground">
              <li>
                <span class="text-primary">·</span>
                MD5, SHA-1, security-context Math.random()
              </li>
              <li>
                <span class="text-primary">·</span>
                JWT alg=none, CORS * + credentials, disabled TLS
              </li>
              <li>
                <span class="text-primary">·</span>
                GitHub Actions injection, Dockerfile curl|sh &amp;
                deserialization
              </li>
            </ul>
          </div>
        </div>
      </div>

      <!-- AI, Agents & MCP Security -->
      <div class="rounded-sm border border-border bg-card p-6">
        <div class="flex items-center gap-3 mb-4">
          <div
            class="flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-background"
          >
            <Bot class="h-4 w-4 text-primary" />
          </div>
          <div class="flex items-center gap-2">
            <h2 class="font-mono font-semibold text-foreground">
              AI, Agents &amp; MCP Security
            </h2>
            <Badge variant="outline" class="rounded-sm font-mono text-[11px]">
              9 rules · zero API key
            </Badge>
          </div>
        </div>
        <p class="text-sm text-muted-foreground mb-4 leading-relaxed">
          Dedicated static checks for AI applications, autonomous agents, and
          Model Context Protocol configurations — runs deterministically without
          requiring an external LLM key.
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-mono">
          <div>
            <p
              class="text-foreground mb-1.5 uppercase tracking-wide text-[10px]"
            >
              Agent &amp; Prompt Vectors
            </p>
            <ul class="space-y-1 text-muted-foreground">
              <li>
                <span class="text-primary">·</span>
                User input in JS templates &amp; Python f-string prompts
              </li>
              <li>
                <span class="text-primary">·</span>
                Dynamic tool selection &amp; unsafe LLM output execution
              </li>
              <li>
                <span class="text-primary">·</span>
                trust_remote_code, dangerous deserialization &amp; bypass flags
              </li>
            </ul>
          </div>
          <div>
            <p
              class="text-foreground mb-1.5 uppercase tracking-wide text-[10px]"
            >
              MCP Config Auditing
            </p>
            <ul class="space-y-1 text-muted-foreground">
              <li>
                <span class="text-primary">·</span>
                Hardcoded secrets in mcp.json / claude_desktop_config.json
              </li>
              <li>
                <span class="text-primary">·</span>
                Shell wrappers (sh -c) &amp; unpinned npx/uvx -y commands
              </li>
              <li>
                <span class="text-primary">·</span>
                Wildcard autoApprove / alwaysAllow tool permissions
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
          Gemini key. Reviews up to 30 flagged or auth/AI-critical files (5
          concurrent, 3-minute cap) with prompt-injection delimiting,
          static-finding deduplication context, and line + snippet evidence
          grounding to discard hallucinated findings.
        </p>
      </div>

      <!-- Repo Config, Triage & Diffs -->
      <div class="rounded-sm border border-border bg-card p-6">
        <div class="flex items-center gap-3 mb-4">
          <div
            class="flex h-9 w-9 items-center justify-center rounded-sm border border-border bg-background"
          >
            <SlidersHorizontal class="h-4 w-4 text-muted-foreground" />
          </div>
          <h2 class="font-mono font-semibold text-foreground">
            Repo Config, Triage &amp; Diffs
          </h2>
        </div>
        <p class="text-sm text-muted-foreground mb-4 leading-relaxed">
          Customize signal-to-noise per repository with
          <code class="text-foreground">.trespass.yml</code>
          (<code class="text-foreground">ignore_paths</code>,
          <code class="text-foreground">ignore_rules</code>,
          <code class="text-foreground">min_severity</code>) and inline
          <code class="text-foreground">trespass-ignore</code>
          comments. Findings receive line-independent SHA-256 fingerprints for
          persistent triage (<code class="text-foreground"
            >false_positive</code
          >,
          <code class="text-foreground">acknowledged</code>,
          <code class="text-foreground">accepted_risk</code>) and scan-to-scan
          <code class="text-foreground">+new</code>
          /
          <code class="text-foreground">✓fixed</code>
          diffing.
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  ArrowRight,
  Code2,
  Github,
  KeyRound,
  Package,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-vue-next";

useHead({
  title: "Trespass — GitHub Repository Security Scanner",
  meta: [
    {
      name: "description",
      content:
        "Scan your GitHub repositories for hardcoded secrets, vulnerable dependencies, SAST issues, and LLM prompt injection vectors.",
    },
  ],
});

const {
  public: { version },
} = useRuntimeConfig();
const { session } = await useAuthSession();

const scanCategories = [
  {
    icon: KeyRound,
    index: "01",
    label: "Secrets Detection",
    desc: "API keys, tokens, PEM private keys, and connection strings — including secrets inside comments.",
    tone: "var(--sev-critical)",
  },
  {
    icon: Package,
    index: "02",
    label: "Dependency CVEs",
    desc: "Hydrated OSV.dev advisories across npm, pnpm, yarn, Python, Go, and Rust lockfiles.",
    tone: "var(--sev-high)",
  },
  {
    icon: Code2,
    index: "03",
    label: "SAST & LLM Vectors",
    desc: "SQL injection, command execution, XSS, weak crypto, and OWASP LLM01 prompt injection.",
    tone: "var(--sev-medium)",
  },
  {
    icon: Sparkles,
    index: "04",
    label: "AI Code Review",
    desc: "Optional deep review on flagged and auth-critical files using your own encrypted API key.",
    tone: "var(--primary)",
  },
];

const steps = [
  {
    n: "01",
    label: "Connect",
    desc: "Authenticate with GitHub OAuth. Optionally add a PAT for private repositories and lock-in AES-256-GCM encryption.",
  },
  {
    n: "02",
    label: "Inspect",
    desc: "Trespass fetches the repository archive in one call, audits lockfiles via OSV.dev, and runs static + LLM layers.",
  },
  {
    n: "03",
    label: "Remediate",
    desc: "Filter findings by severity or category, copy structured fix prompts for your agent, or open redacted GitHub issues.",
  },
];
</script>

<template>
  <div>
    <!-- Hero -->
    <section
      class="relative overflow-hidden border-b border-border px-4 py-20 lg:py-28"
    >
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_75%_45%_at_50%_-10%,color-mix(in_srgb,var(--primary)_10%,transparent),transparent)]"
      />

      <div class="container relative mx-auto max-w-5xl">
        <div
          class="grid grid-cols-1 items-end gap-10 lg:grid-cols-12 lg:gap-12"
        >
          <div class="flex flex-col gap-6 lg:col-span-7">
            <div
              class="inline-flex w-fit items-center gap-2.5 border border-border bg-card px-3 py-1.5 font-mono text-[11px] text-muted-foreground"
            >
              <span
                class="h-2 w-2 rounded-full bg-primary animate-[pulse-dot_2.4s_ease-in-out_infinite] motion-reduce:animate-none"
                aria-hidden="true"
              />
              <span>open source · self-hostable · zero telemetry</span>
            </div>

            <div class="flex flex-col gap-3">
              <p class="font-mono text-xs tracking-wide text-muted-foreground">
                <span class="text-primary">$</span>
                trespass scan .
              </p>

              <h1
                class="font-display text-[clamp(36px,6vw,64px)] leading-[0.98] font-bold tracking-[-0.03em] text-foreground"
              >
                Find vulnerabilities
                <br>
                <span class="text-primary">before attackers do.</span>
              </h1>
            </div>

            <p
              class="max-w-[56ch] text-base leading-relaxed text-muted-foreground"
            >
              Four-layer security inspection for your GitHub repositories —
              hardcoded secrets, lockfile CVEs via OSV.dev, SAST &amp; prompt
              injection patterns, and optional LLM review.
            </p>

            <div class="flex flex-wrap items-center gap-3 pt-1 font-mono">
              <NuxtLink
                v-if="!session"
                to="/login"
                class="inline-flex items-center gap-2 border border-primary bg-primary px-5 py-2.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
              >
                <Github class="h-3.5 w-3.5" />
                <span>[ sign in with github ]</span>
                <ArrowRight class="h-3.5 w-3.5" />
              </NuxtLink>
              <NuxtLink
                v-else
                to="/dashboard"
                class="inline-flex items-center gap-2 border border-primary bg-primary px-5 py-2.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
              >
                <Zap class="h-3.5 w-3.5" />
                <span>[ open dashboard ]</span>
                <ArrowRight class="h-3.5 w-3.5" />
              </NuxtLink>

              <a
                href="https://github.com/carvalhocaio/trespass"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-2 border border-border bg-card px-5 py-2.5 text-xs text-foreground transition-colors hover:border-primary/45 hover:text-primary"
              >
                <Github class="h-3.5 w-3.5" />
                <span>[ source ]</span>
              </a>
            </div>
          </div>

          <!-- Telemetry preview card -->
          <aside
            aria-label="Sample inspection report"
            class="border border-border bg-card p-5 font-mono lg:col-span-5"
          >
            <div
              class="mb-4 flex items-center justify-between border-b border-border pb-3 text-[11px] text-muted-foreground"
            >
              <span>~/inspection</span>
              <span class="tabular text-primary">PASS · 3.8s</span>
            </div>

            <div class="space-y-2.5 text-xs">
              <div
                class="flex items-center justify-between border-b border-dashed border-border pb-2.5"
              >
                <span class="text-muted-foreground">archive ingest</span>
                <span class="tabular text-foreground">214 files · 1 req</span>
              </div>
              <div
                class="flex items-center justify-between border-b border-dashed border-border pb-2.5"
              >
                <span class="text-muted-foreground">dependency audit</span>
                <span class="tabular text-[var(--sev-high)]"
                  >127 pkgs · 2 CVEs</span
                >
              </div>
              <div
                class="flex items-center justify-between border-b border-dashed border-border pb-2.5"
              >
                <span class="text-muted-foreground">secrets &amp; sast</span>
                <span class="tabular text-[var(--sev-critical)]"
                  >3 files flagged</span
                >
              </div>
              <div class="flex items-center justify-between pt-0.5">
                <span class="text-muted-foreground">findings summary</span>
                <span class="tabular font-semibold text-foreground">
                  <span class="text-[var(--sev-critical)]">1C</span>
                  ·
                  <span class="text-[var(--sev-high)]">3H</span>
                  ·
                  <span class="text-[var(--sev-medium)]">4M</span>
                </span>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </section>

    <!-- [ 01 ] Workflow -->
    <section class="border-b border-border px-4 py-20">
      <div class="container mx-auto max-w-5xl">
        <div class="mb-10 flex flex-wrap items-baseline justify-between gap-4">
          <h2
            class="font-mono text-base font-medium text-foreground sm:text-lg"
          >
            <span class="tabular text-primary">[ 01 ]</span>
            workflow
            <span class="text-muted-foreground"> — three steps to signal</span>
          </h2>
        </div>

        <div class="grid gap-4 md:grid-cols-3">
          <div
            v-for="step in steps"
            :key="step.n"
            class="border border-border bg-card p-6"
          >
            <div
              class="mb-4 flex items-center justify-between font-mono text-xs"
            >
              <span class="tabular text-primary">{{ step.n }}</span>
              <span
                class="text-[10px] uppercase tracking-widest text-muted-foreground"
              >
                phase
              </span>
            </div>
            <h3 class="font-display text-lg font-semibold text-foreground mb-2">
              {{ step.label }}
            </h3>
            <p class="text-sm text-muted-foreground leading-relaxed">
              {{ step.desc }}
            </p>
          </div>
        </div>
      </div>
    </section>

    <!-- [ 02 ] Analysis layers -->
    <section class="border-b border-border px-4 py-20">
      <div class="container mx-auto max-w-5xl">
        <div class="mb-10 flex flex-wrap items-baseline justify-between gap-4">
          <h2
            class="font-mono text-base font-medium text-foreground sm:text-lg"
          >
            <span class="tabular text-primary">[ 02 ]</span>
            analysis layers
            <span class="text-muted-foreground"> — single-pass pipeline</span>
          </h2>
          <NuxtLink
            to="/about"
            class="font-mono text-xs text-muted-foreground transition-colors hover:text-primary"
          >
            inspect rules →
          </NuxtLink>
        </div>

        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div
            v-for="cat in scanCategories"
            :key="cat.label"
            class="rounded-sm border border-border bg-card transition-colors duration-200 hover:border-primary/40"
          >
            <div class="p-6 flex h-full flex-col gap-4">
              <div class="flex items-center justify-between">
                <div
                  class="inline-flex h-9 w-9 items-center justify-center rounded-sm border"
                  :style="{
                    color: cat.tone,
                    borderColor: `color-mix(in srgb, ${cat.tone} 35%, transparent)`,
                    backgroundColor: `color-mix(in srgb, ${cat.tone} 10%, transparent)`,
                  }"
                >
                  <component :is="cat.icon" class="h-4 w-4" />
                </div>
                <span
                  class="font-mono text-[11px] tabular text-muted-foreground"
                >
                  {{ cat.index }}
                </span>
              </div>
              <div>
                <h3
                  class="font-display text-base font-semibold text-foreground mb-1.5"
                >
                  {{ cat.label }}
                </h3>
                <p class="text-xs text-muted-foreground leading-relaxed">
                  {{ cat.desc }}
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- Footer -->
    <footer class="px-4 py-8">
      <div
        class="container mx-auto max-w-5xl flex flex-col sm:flex-row items-center justify-between gap-4 font-mono text-xs text-muted-foreground"
      >
        <div class="flex items-center gap-2.5">
          <ShieldCheck class="h-4 w-4 text-primary" />
          <span class="font-semibold tracking-[0.14em] text-foreground">
            TRESPASS
          </span>
          <span>·</span>
          <span>Open source security scanner</span>
          <span>·</span>
          <span class="tabular">v{{ version }}</span>
        </div>
        <div class="flex items-center gap-4">
          <NuxtLink to="/about" class="hover:text-primary transition-colors">
            about
          </NuxtLink>
          <NuxtLink
            to="/contributing"
            class="hover:text-primary transition-colors"
          >
            contributing
          </NuxtLink>
          <a
            href="https://github.com/carvalhocaio/trespass"
            target="_blank"
            rel="noopener noreferrer"
            class="hover:text-primary transition-colors inline-flex items-center gap-1.5"
          >
            <Github class="h-3.5 w-3.5" />
            github
          </a>
        </div>
      </div>
    </footer>
  </div>
</template>

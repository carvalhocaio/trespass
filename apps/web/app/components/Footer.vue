<script setup lang="ts">
import { Github, ShieldCheck } from "lucide-vue-next";

const {
  public: { version },
} = useRuntimeConfig();
</script>

<template>
  <footer class="border-t border-border bg-background px-4 py-6">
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
        <span
          data-testid="app-version"
          class="rounded-sm border border-border bg-card px-1.5 py-0.5 text-[11px] text-foreground/80 tabular"
        >
          v{{ version }}
        </span>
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
</template>

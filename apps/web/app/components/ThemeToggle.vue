<script setup lang="ts">
import { Moon, Sun } from "lucide-vue-next";

const colorMode = useColorMode();
const isDark = computed(() => colorMode.value !== "light");

function toggleTheme() {
  colorMode.preference = isDark.value ? "light" : "dark";
}
</script>

<template>
  <ClientOnly>
    <button
      type="button"
      class="inline-flex items-center gap-1.5 rounded-sm border border-border bg-card px-2.5 py-1 font-mono text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
      :aria-label="
        isDark
          ? 'obsidian — switch to Washi light theme'
          : 'washi — switch to Obsidian dark theme'
      "
      @click="toggleTheme"
    >
      <Moon v-if="isDark" class="h-3 w-3 shrink-0 text-primary" />
      <Sun v-else class="h-3 w-3 shrink-0 text-primary" />
      <span>{{ isDark ? "obsidian" : "washi" }}</span>
    </button>
    <template #fallback>
      <span
        class="inline-flex items-center gap-1.5 rounded-sm border border-border bg-card px-2.5 py-1 font-mono text-[11px] text-muted-foreground"
      >
        <span class="h-3 w-3 shrink-0" aria-hidden="true" />
        obsidian
      </span>
    </template>
  </ClientOnly>
</template>

<script setup lang="ts">
import type { InlineToken } from "@/lib/markdown";

defineProps<{
  tokens: InlineToken[];
}>();
</script>

<template>
  <template v-for="(tok, idx) in tokens" :key="idx">
    <code
      v-if="tok.type === 'code'"
      class="px-1.5 py-0.5 rounded-sm bg-background border border-border font-mono text-[12px] text-foreground break-words"
      >{{ tok.value }}</code
    >
    <strong
      v-else-if="tok.type === 'strong'"
      class="font-semibold text-foreground"
      >{{ tok.value }}</strong
    >
    <em v-else-if="tok.type === 'em'" class="italic">{{ tok.value }}</em>
    <a
      v-else-if="tok.type === 'link'"
      :href="tok.href"
      target="_blank"
      rel="noopener noreferrer"
      class="text-primary hover:underline break-all"
      >{{ tok.label }}</a
    >
    <template v-else>{{ tok.value }}</template>
  </template>
</template>

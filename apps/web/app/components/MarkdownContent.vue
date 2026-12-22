<script setup lang="ts">
import { parseMarkdown } from "@/lib/markdown";

const props = withDefaults(
  defineProps<{
    content: string;
    tone?: "default" | "muted";
  }>(),
  {
    tone: "muted",
  }
);

const blocks = computed(() => parseMarkdown(props.content));
const textClass = computed(() =>
  props.tone === "default" ? "text-foreground" : "text-muted-foreground"
);
</script>

<template>
  <div class="space-y-2.5">
    <template v-for="(block, idx) in blocks" :key="idx">
      <div
        v-if="block.type === 'meta'"
        class="flex flex-wrap items-center gap-1.5 pb-1"
      >
        <span
          v-for="item in block.items"
          :key="`${item.label}:${item.value}`"
          class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-background border border-border font-mono text-[11px]"
        >
          <span class="text-muted-foreground">{{ item.label }}:</span>
          <span
            :class="
              item.label === 'Fixed in'
                ? 'text-primary font-medium'
                : 'text-foreground'
            "
            >{{ item.value }}</span
          >
        </span>
      </div>

      <h4
        v-else-if="block.type === 'heading'"
        class="text-xs font-mono font-semibold uppercase tracking-wider text-foreground pt-1.5"
      >
        <MarkdownInline :tokens="block.tokens" />
      </h4>

      <pre
        v-else-if="block.type === 'code'"
        class="p-3 rounded-sm bg-background border border-border text-xs font-mono text-foreground overflow-x-auto leading-relaxed"
      ><code>{{ block.text }}</code></pre>

      <component
        :is="block.ordered ? 'ol' : 'ul'"
        v-else-if="block.type === 'list'"
        class="space-y-1 text-sm leading-relaxed pl-5"
        :class="[block.ordered ? 'list-decimal' : 'list-disc', textClass]"
      >
        <li v-for="(itemTokens, itemIdx) in block.items" :key="itemIdx">
          <MarkdownInline :tokens="itemTokens" />
        </li>
      </component>

      <blockquote
        v-else-if="block.type === 'quote'"
        class="border-l-2 border-primary/40 pl-3 text-sm italic leading-relaxed"
        :class="textClass"
      >
        <MarkdownInline :tokens="block.tokens" />
      </blockquote>

      <p v-else class="text-sm leading-relaxed" :class="textClass">
        <MarkdownInline :tokens="block.tokens" />
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
export type BadgeSeverity =
  | "critical"
  | "high"
  | "medium"
  | "low"
  | "info"
  | "clean";

const props = defineProps<{
  severity: BadgeSeverity;
  count?: number;
}>();

const COLOR_VAR: Record<BadgeSeverity, string> = {
  critical: "var(--sev-critical)",
  high: "var(--sev-high)",
  medium: "var(--sev-medium)",
  low: "var(--sev-low)",
  info: "var(--sev-info)",
  clean: "var(--sev-clean)",
};

const badgeStyle = computed(() => {
  const tone = COLOR_VAR[props.severity];
  return {
    color: tone,
    borderColor: `color-mix(in srgb, ${tone} 35%, transparent)`,
    backgroundColor: `color-mix(in srgb, ${tone} 10%, transparent)`,
  };
});
</script>

<template>
  <span
    class="inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider tabular"
    :style="badgeStyle"
  >
    <span>{{ severity }}</span>
    <span v-if="count !== undefined">{{ count }}</span>
  </span>
</template>

<script lang="ts" setup>
import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-vue-next";

import type { ToasterProps } from "vue-sonner";
import { Toaster as Sonner } from "vue-sonner";
import { cn } from "@/lib/utils";

const props = defineProps<ToasterProps>();
</script>

<template>
  <Sonner
    :class="cn('toaster group', props.class)"
    :style="{
      '--normal-bg': 'var(--popover)',
      '--normal-text': 'var(--popover-foreground)',
      '--normal-border': 'var(--border)',
      '--border-radius': 'var(--radius)',
      '--gray2': 'hsl(var(--popover) / 0.9)',
      '--gray3': 'var(--border)',
      '--gray4': 'var(--border)',
      '--gray5': 'var(--border)',
      '--gray12': 'var(--popover-foreground)',
    }"
    v-bind="props"
    :toast-options="{
      classes: {
        toast:
          'rounded-sm border border-border bg-popover text-popover-foreground font-sans shadow-lg',
      },
      ...props.toastOptions,
    }"
  >
    <template #success-icon>
      <CircleCheckIcon class="size-4 text-[var(--sev-clean)]" />
    </template>
    <template #info-icon>
      <InfoIcon class="size-4 text-primary" />
    </template>
    <template #warning-icon>
      <TriangleAlertIcon class="size-4 text-[var(--sev-medium)]" />
    </template>
    <template #error-icon>
      <OctagonXIcon class="size-4 text-[var(--sev-critical)]" />
    </template>
    <template #loading-icon>
      <div>
        <Loader2Icon class="size-4 animate-spin" />
      </div>
    </template>
    <template #close-icon>
      <XIcon class="size-4" />
    </template>
  </Sonner>
</template>

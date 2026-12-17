<script setup lang="ts">
import { AlertTriangle } from "lucide-vue-next";

import { SECRET_SNIPPET_PLACEHOLDER } from "@/lib/github-issue";

defineProps<{
  open: boolean;
  repoFullName: string;
  findingTitle: string;
  containsSecret: boolean;
}>();

const emit = defineEmits<{
  "update:open": [value: boolean];
  confirm: [];
}>();
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="max-w-md rounded-sm border-border">
      <DialogHeader>
        <DialogTitle class="font-mono text-sm flex items-center gap-2">
          <AlertTriangle class="h-4 w-4 text-[var(--sev-medium)]" />
          Publish this finding?
        </DialogTitle>
        <DialogDescription class="text-xs leading-relaxed">
          Trespass will open GitHub's new issue form for
          <span class="font-mono text-foreground">{{ repoFullName }}</span>
          pre-filled with
          <span class="font-mono text-foreground">{{ findingTitle }}</span>.
          Anything you submit there is public — visible to anyone who can see
          the repository.
        </DialogDescription>
      </DialogHeader>

      <p
        v-if="containsSecret"
        class="rounded-sm border border-[var(--sev-medium)]/35 bg-[var(--sev-medium)]/10 p-3 text-xs text-foreground leading-relaxed"
      >
        This is a secret finding, so the matched line is replaced with
        <span class="font-mono font-semibold"
          >{{ SECRET_SNIPPET_PLACEHOLDER }}</span
        >
        — the credential is never sent to GitHub. Revoke and rotate it instead
        of describing it in the issue.
      </p>

      <DialogFooter class="gap-2 sm:gap-2">
        <Button
          variant="outline"
          size="sm"
          class="font-mono text-xs rounded-sm"
          @click="emit('update:open', false)"
        >
          Cancel
        </Button>
        <Button
          size="sm"
          class="bg-primary text-primary-foreground hover:bg-primary/90 font-mono text-xs rounded-sm"
          @click="emit('confirm')"
        >
          Open on GitHub
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>

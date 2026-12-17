<script setup lang="ts">
import { Github, Lock, ShieldCheck } from "lucide-vue-next";

useHead({ title: "Sign In — Trespass" });

const { $authClient } = useNuxtApp();
const { session } = await useAuthSession();

watchEffect(() => {
  if (session.value) {
    navigateTo("/dashboard", { replace: true });
  }
});

const loading = ref(false);
const authError = ref("");

async function handleGithub() {
  loading.value = true;
  authError.value = "";
  const { origin } = useRequestURL();
  try {
    await $authClient.signIn.social({
      provider: "github",
      callbackURL: `${origin}/dashboard`,
    });
  } catch (e: unknown) {
    authError.value = e instanceof Error ? e.message : "GitHub sign-in failed";
    loading.value = false;
  }
}
</script>

<template>
  <div
    class="relative min-h-[calc(100vh-3.5rem)] flex items-center justify-center px-4"
  >
    <div
      aria-hidden="true"
      class="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_55%_35%_at_50%_45%,color-mix(in_srgb,var(--primary)_9%,transparent),transparent)]"
    />

    <div
      class="relative w-full max-w-sm border border-border bg-card p-8 flex flex-col gap-6"
    >
      <div
        class="flex items-center justify-between border-b border-border pb-4 font-mono text-[11px] text-muted-foreground"
      >
        <span class="inline-flex items-center gap-2">
          <ShieldCheck class="h-3.5 w-3.5 text-primary" />
          TRESPASS // AUTH
        </span>
        <span>OAUTH 2.0</span>
      </div>

      <div>
        <h1
          class="font-display text-2xl font-bold tracking-tight text-foreground"
        >
          Authenticate
        </h1>
        <p class="text-sm text-muted-foreground mt-1 leading-relaxed">
          Sign in with your GitHub account to sync repositories and run security
          inspections.
        </p>
      </div>

      <div class="flex flex-col gap-3">
        <Button
          class="w-full gap-2 rounded-sm font-mono text-xs bg-primary text-primary-foreground hover:bg-primary/90"
          :disabled="loading"
          @click="handleGithub"
        >
          <Github class="h-4 w-4" />
          {{ loading ? "Redirecting..." : "[ continue with github ]" }}
        </Button>

        <div
          v-if="authError"
          class="flex items-center gap-2 p-3 rounded-sm bg-destructive/10 border border-destructive/30 text-destructive text-xs font-mono"
        >
          <Lock class="h-3.5 w-3.5 shrink-0" />
          {{ authError }}
        </div>
      </div>

      <p class="text-[11px] font-mono text-muted-foreground">
        Credentials stored in Settings are encrypted at rest with AES-256-GCM.
      </p>
    </div>
  </div>
</template>

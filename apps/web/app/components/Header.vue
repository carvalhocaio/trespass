<script setup lang="ts">
import ThemeToggle from "./ThemeToggle.vue";
import UserMenu from "./UserMenu.vue";

const route = useRoute();

const navLinks = [
  { label: "Dashboard", to: "/dashboard" },
  { label: "About", to: "/about" },
  { label: "Contributing", to: "/contributing" },
];
</script>

<template>
  <header
    class="sticky top-0 z-40 w-full border-b border-border bg-background/85 backdrop-blur-md"
  >
    <div
      class="container mx-auto px-4 max-w-5xl h-14 flex items-center justify-between gap-4"
    >
      <div class="flex items-center gap-6">
        <NuxtLink to="/" class="flex items-center gap-2.5 group">
          <span
            class="h-2 w-2 rounded-full bg-primary animate-[pulse-dot_2.4s_ease-in-out_infinite] motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span
            class="font-mono font-semibold text-sm tracking-[0.16em] text-foreground group-hover:text-primary transition-colors"
          >
            TRESPASS
          </span>
        </NuxtLink>

        <nav class="hidden md:flex items-center gap-1 font-mono text-xs">
          <NuxtLink
            v-for="link in navLinks"
            :key="link.to"
            :to="link.to"
            class="px-3 py-1.5 rounded-sm transition-colors border"
            :class="
              route.path.startsWith(link.to)
                ? 'text-primary border-primary/35 bg-primary/10'
                : 'text-muted-foreground border-transparent hover:text-foreground hover:bg-secondary'
            "
          >
            {{ link.label }}
          </NuxtLink>
        </nav>
      </div>

      <div class="flex items-center gap-2.5">
        <ThemeToggle />
        <UserMenu />
      </div>
    </div>
  </header>
</template>

<script setup lang="ts"></script>

<template>
  <div class="min-h-screen flex flex-col bg-background text-foreground">
    <div class="noise-overlay" aria-hidden="true" />
    <Header />
    <main class="flex-1 bg-background">
      <slot />
    </main>
    <Footer />
  </div>
</template>

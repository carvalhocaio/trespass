<script setup lang="ts">
import "vue-sonner/style.css";
import { Toaster } from "@/components/ui/sonner";

const colorMode = useColorMode();
const toasterTheme = computed(() =>
  colorMode.value === "light" ? "light" : "dark"
);
</script>

<template>
  <NuxtAnnouncer />
  <NuxtRouteAnnouncer />
  <NuxtLoadingIndicator color="#2dd4bf" />
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
  <ClientOnly>
    <Toaster position="bottom-right" :theme="toasterTheme" />
  </ClientOnly>
</template>

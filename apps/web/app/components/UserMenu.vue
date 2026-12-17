<script setup lang="ts">
import {
  ChevronDown,
  Github,
  Info,
  LayoutDashboard,
  LogOut,
} from "lucide-vue-next";
import { toast } from "vue-sonner";

const { $authClient } = useNuxtApp();
const { session } = await useAuthSession();

const avatarSrc = computed(() => {
  const image = session.value?.user.image;
  if (!image) {
    return;
  }
  try {
    const url = new URL(image);
    if (url.hostname === "avatars.githubusercontent.com") {
      url.searchParams.set("s", "64");
      return url.toString();
    }
  } catch {
    return image;
  }
  return image;
});

async function signOut() {
  await $authClient.signOut({
    fetchOptions: {
      onSuccess: () => {
        toast.success("Signed out");
        navigateTo("/", { replace: true, external: true });
      },
      onError: (err: { error: { message: string } }) => {
        toast.error(err.error.message ?? "Sign out failed");
      },
    },
  });
}
</script>

<template>
  <div>
    <Button
      v-if="!session"
      variant="outline"
      size="sm"
      as-child
      class="rounded-sm border-primary/45 text-primary hover:bg-primary/10 font-mono text-xs"
    >
      <NuxtLink to="/login">
        <Github class="h-3.5 w-3.5 mr-1.5" />
        Sign In
      </NuxtLink>
    </Button>

    <DropdownMenu v-else>
      <DropdownMenuTrigger as-child>
        <button
          type="button"
          class="group inline-flex items-center gap-2 rounded-sm border border-border bg-card px-2 py-1 text-xs font-mono text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground data-[state=open]:border-primary/45 data-[state=open]:text-foreground"
        >
          <Avatar class="h-5 w-5 rounded-sm">
            <AvatarImage
              v-if="avatarSrc"
              :src="avatarSrc"
              :alt="session.user.name ?? 'User'"
              width="20"
              height="20"
              decoding="async"
            />
            <AvatarFallback
              class="rounded-sm bg-primary/15 text-primary text-[10px] font-mono"
            >
              {{ (session.user.name ?? "U")[0]?.toUpperCase() }}
            </AvatarFallback>
          </Avatar>
          <span class="hidden sm:inline max-w-36 truncate">
            {{ session.user.name ?? session.user.email }}
          </span>
          <ChevronDown
            class="h-3 w-3 text-muted-foreground transition-transform duration-150 group-data-[state=open]:rotate-180"
          />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" :side-offset="8" class="w-60">
        <DropdownMenuLabel class="px-2.5 py-2 font-normal">
          <div class="flex items-center gap-2.5">
            <Avatar class="h-7 w-7 rounded-sm shrink-0 border border-border">
              <AvatarImage
                v-if="avatarSrc"
                :src="avatarSrc"
                :alt="session.user.name ?? 'User'"
                width="28"
                height="28"
                decoding="async"
              />
              <AvatarFallback
                class="rounded-sm bg-primary/15 text-primary text-xs font-mono"
              >
                {{ (session.user.name ?? "U")[0]?.toUpperCase() }}
              </AvatarFallback>
            </Avatar>
            <div class="flex flex-col gap-0.5 min-w-0">
              <span class="font-medium text-xs text-foreground truncate">
                {{ session.user.name }}
              </span>
              <span
                class="text-[11px] font-mono text-muted-foreground truncate"
              >
                {{ session.user.email }}
              </span>
            </div>
          </div>
        </DropdownMenuLabel>

        <DropdownMenuSeparator class="md:hidden my-1" />
        <DropdownMenuItem as-child class="md:hidden">
          <NuxtLink
            to="/dashboard"
            class="flex items-center gap-2.5 rounded-sm px-2.5 py-2 font-mono text-xs text-muted-foreground focus:bg-secondary focus:text-foreground cursor-pointer"
          >
            <LayoutDashboard class="h-3.5 w-3.5" />
            Dashboard
          </NuxtLink>
        </DropdownMenuItem>
        <DropdownMenuItem as-child class="md:hidden">
          <NuxtLink
            to="/about"
            class="flex items-center gap-2.5 rounded-sm px-2.5 py-2 font-mono text-xs text-muted-foreground focus:bg-secondary focus:text-foreground cursor-pointer"
          >
            <Info class="h-3.5 w-3.5" />
            About
          </NuxtLink>
        </DropdownMenuItem>

        <DropdownMenuSeparator class="my-1" />
        <DropdownMenuItem
          class="flex items-center gap-2.5 rounded-sm px-2.5 py-2 font-mono text-xs text-muted-foreground transition-colors focus:bg-[var(--sev-critical)]/10 focus:text-[var(--sev-critical)] cursor-pointer"
          @click="signOut"
        >
          <LogOut class="h-3.5 w-3.5" />
          Sign Out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
</template>

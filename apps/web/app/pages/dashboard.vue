<script setup lang="ts">
import {
  Clock,
  GitBranch,
  History,
  Play,
  RefreshCw,
  Search,
  Settings2,
  Shield,
} from "lucide-vue-next";
import { toast } from "vue-sonner";
import { readApiErrorMessage } from "../lib/api-error";

useHead({ title: "Dashboard — Trespass" });

definePageMeta({ middleware: ["auth"] });

const { apiFetch } = useApi();
const { hasLlmKey, hasPat, statusLoaded, llmModel, loadLlmStatus } =
  useLlmStatus();
const { startScan: startScanRequest } = useStartScan();

interface ScanSummary {
  critical: number;
  high: number;
  info?: number;
  low: number;
  medium: number;
  total: number;
}

interface Repo {
  fullName: string;
  id: string;
  isPrivate: boolean;
  language: string | null;
  lastScan?: {
    id: string;
    status: string;
    summary: ScanSummary | null;
    finishedAt: string | null;
  } | null;
  name: string;
  pushedAt?: string | null;
}

interface RepoScanHistoryItem {
  branch?: string | null;
  commitSha?: string | null;
  createdAt: string;
  error: string | null;
  finishedAt: string | null;
  id: string;
  includeLlm: boolean;
  startedAt: string | null;
  status: string;
  summary: ScanSummary | null;
}

type RepoFilter = "all" | "critical_high" | "clean" | "unscanned" | "private";

const repos = ref<Repo[]>([]);
const search = ref("");
const activeFilter = ref<RepoFilter>("all");
const loadingRepos = ref(true);
const syncing = ref(false);
const scanningId = ref<string | null>(null);

const pendingScanRepo = ref<Repo | null>(null);
const scanDialogOpen = ref(false);

const historyOpen = ref(false);
const historyRepo = ref<Repo | null>(null);
const historyLoading = ref(false);
const historyItems = ref<RepoScanHistoryItem[]>([]);

function isRepoClean(repo: Repo): boolean {
  const s = repo.lastScan?.summary;
  if (!s) {
    return false;
  }
  return s.critical === 0 && s.high === 0 && s.medium === 0 && s.low === 0;
}

function hasCriticalOrHigh(repo: Repo): boolean {
  const s = repo.lastScan?.summary;
  return Boolean(s && (s.critical > 0 || s.high > 0));
}

const posture = computed(() => {
  let criticalHigh = 0;
  let clean = 0;
  let unscanned = 0;
  for (const r of repos.value) {
    if (!r.lastScan) {
      unscanned++;
    } else if (hasCriticalOrHigh(r)) {
      criticalHigh++;
    } else if (isRepoClean(r)) {
      clean++;
    }
  }
  return {
    total: repos.value.length,
    criticalHigh,
    clean,
    unscanned,
  };
});

const filterTabs: { id: RepoFilter; label: string }[] = [
  { id: "all", label: "all" },
  { id: "critical_high", label: "critical / high" },
  { id: "clean", label: "clean" },
  { id: "unscanned", label: "unscanned" },
  { id: "private", label: "private" },
];

const filteredRepos = computed(() => {
  const q = search.value.trim().toLowerCase();
  return repos.value.filter((repo) => {
    if (q && !repo.fullName.toLowerCase().includes(q)) {
      return false;
    }
    switch (activeFilter.value) {
      case "critical_high":
        return hasCriticalOrHigh(repo);
      case "clean":
        return isRepoClean(repo);
      case "unscanned":
        return !repo.lastScan;
      case "private":
        return repo.isPrivate;
      default:
        return true;
    }
  });
});

async function fetchRepos() {
  try {
    const res = await apiFetch<Repo[]>("/api/repos");
    repos.value = res ?? [];
  } catch {
    toast.error("Failed to load repositories");
  }
}

async function syncRepos() {
  syncing.value = true;
  try {
    const res = await apiFetch<{ synced: number; mode: "pat" | "oauth" }>(
      "/api/repos/sync",
      { method: "POST" }
    );
    if (res.mode === "oauth") {
      toast.success(`Synced ${res.synced} public repositories`, {
        description:
          "Without a PAT, only public repositories are synced and scanned. Add a PAT in Settings for private repos.",
      });
    } else {
      toast.success(`Synced ${res.synced} repositories`);
    }
    await fetchRepos();
  } catch (err) {
    toast.error(readApiErrorMessage(err, "Failed to sync repositories"));
  } finally {
    syncing.value = false;
  }
}

function startScan(repo: Repo) {
  if (!hasLlmKey.value) {
    executeScan(repo, false);
    return;
  }
  pendingScanRepo.value = repo;
  scanDialogOpen.value = true;
}

async function executeScan(repo: Repo, withLlm: boolean) {
  scanningId.value = repo.id;
  scanDialogOpen.value = false;
  const ok = await startScanRequest(repo.id, withLlm);
  if (!ok) {
    scanningId.value = null;
  }
}

async function openHistory(repo: Repo) {
  historyRepo.value = repo;
  historyOpen.value = true;
  historyLoading.value = true;
  historyItems.value = [];
  try {
    const res = await apiFetch<RepoScanHistoryItem[]>(
      `/api/repos/${repo.id}/scans`
    );
    historyItems.value = res ?? [];
  } catch {
    toast.error("Failed to load scan history");
  } finally {
    historyLoading.value = false;
  }
}

function isScanActive(repo: Repo): boolean {
  const st = repo.lastScan?.status;
  return st === "running" || st === "queued";
}

function scanButtonLabel(repo: Repo): string {
  if (scanningId.value === repo.id) {
    return "Starting...";
  }
  return repo.lastScan ? "Re-scan" : "Scan";
}

function formatDate(iso: string | null): string {
  if (!iso) {
    return "—";
  }
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatRelative(iso: string | null | undefined): string {
  if (!iso) {
    return "";
  }
  const diffSec = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  const units: [number, string][] = [
    [31_536_000, "y"],
    [2_592_000, "mo"],
    [86_400, "d"],
    [3600, "h"],
    [60, "m"],
  ];
  for (const [size, label] of units) {
    if (diffSec >= size) {
      return `${Math.floor(diffSec / size)}${label} ago`;
    }
  }
  return "just now";
}

onMounted(async () => {
  try {
    await Promise.all([fetchRepos(), loadLlmStatus()]);
  } finally {
    loadingRepos.value = false;
  }
});
</script>

<template>
  <div class="container mx-auto px-4 py-8 max-w-5xl">
    <!-- Header -->
    <div class="mb-6">
      <p class="font-mono text-[11px] text-primary mb-1">~/repositories</p>
      <div
        class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
      >
        <h1
          class="font-display text-2xl font-bold tracking-tight leading-none text-foreground"
        >
          Dashboard
        </h1>
        <div class="flex gap-2 w-full sm:w-auto">
          <Button
            variant="outline"
            size="sm"
            class="rounded-sm border-border font-mono text-xs gap-2 flex-1 justify-center sm:flex-none"
            :disabled="syncing"
            @click="syncRepos"
          >
            <RefreshCw
              class="h-3.5 w-3.5"
              :class="{ 'animate-spin': syncing }"
            />
            {{ syncing ? "Syncing..." : "Sync Repos" }}
          </Button>
          <Button
            size="sm"
            as-child
            class="rounded-sm bg-primary text-primary-foreground hover:bg-primary/90 font-mono text-xs gap-2 flex-1 justify-center sm:flex-none"
          >
            <NuxtLink to="/settings">
              <Settings2 class="h-3.5 w-3.5" />
              Settings
            </NuxtLink>
          </Button>
        </div>
      </div>
    </div>

    <!-- Public-only OAuth notice -->
    <div
      v-if="!loadingRepos && statusLoaded && !hasPat"
      class="mb-5 rounded-sm border border-border bg-card px-4 py-2.5 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between text-xs"
    >
      <div class="flex flex-wrap items-center gap-2 text-muted-foreground">
        <span
          class="font-mono text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-sm border border-primary/35 bg-primary/10 text-primary"
        >
          public only
        </span>
        <span>
          Without a GitHub PAT, only public repositories are synced and scanned.
        </span>
      </div>
      <NuxtLink
        to="/settings"
        class="font-mono text-primary hover:underline shrink-0"
      >
        Add PAT for private repos →
      </NuxtLink>
    </div>

    <!-- ~/posture telemetry strip -->
    <div
      v-if="!loadingRepos && repos.length > 0"
      class="mb-6 border border-border bg-card p-4 font-mono"
    >
      <div
        class="mb-3 flex items-center justify-between border-b border-border pb-2 text-[11px] text-muted-foreground"
      >
        <span>~/posture</span>
        <span class="text-primary">LIVE</span>
      </div>
      <div class="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div>
          <p class="text-[10px] uppercase tracking-wider text-muted-foreground">
            synced repos
          </p>
          <p class="text-xl font-bold text-foreground tabular mt-0.5">
            {{ posture.total }}
          </p>
        </div>
        <div>
          <p class="text-[10px] uppercase tracking-wider text-muted-foreground">
            critical / high
          </p>
          <p
            class="text-xl font-bold tabular mt-0.5"
            :class="posture.criticalHigh > 0 ? 'text-[var(--sev-critical)]' : 'text-foreground'"
          >
            {{ posture.criticalHigh }}
          </p>
        </div>
        <div>
          <p class="text-[10px] uppercase tracking-wider text-muted-foreground">
            clean
          </p>
          <p class="text-xl font-bold text-[var(--sev-clean)] tabular mt-0.5">
            {{ posture.clean }}
          </p>
        </div>
        <div>
          <p class="text-[10px] uppercase tracking-wider text-muted-foreground">
            unscanned
          </p>
          <p class="text-xl font-bold text-muted-foreground tabular mt-0.5">
            {{ posture.unscanned }}
          </p>
        </div>
      </div>
    </div>

    <!-- Search + filter tabs -->
    <div v-if="!loadingRepos && repos.length > 0" class="mb-4 space-y-3">
      <div class="relative">
        <Search
          class="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none"
        />
        <Input
          v-model="search"
          placeholder="Filter repositories..."
          class="pl-9 rounded-sm font-mono text-xs bg-card border-border"
        />
      </div>

      <div class="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
        <button
          v-for="tab in filterTabs"
          :key="tab.id"
          type="button"
          class="px-2.5 py-1 rounded-sm border transition-colors"
          :class="
            activeFilter === tab.id
              ? 'border-primary/45 bg-primary/10 text-primary'
              : 'border-border bg-card text-muted-foreground hover:text-foreground'
          "
          @click="activeFilter = tab.id"
        >
          {{ tab.label }}
        </button>
      </div>
    </div>

    <!-- Loading skeleton -->
    <div v-if="loadingRepos" class="grid gap-3">
      <div
        v-for="i in 3"
        :key="i"
        class="h-20 rounded-sm border border-border bg-card animate-pulse"
      />
    </div>

    <!-- Empty state -->
    <div
      v-else-if="repos.length === 0"
      class="text-center py-16 border border-border rounded-sm bg-card"
    >
      <Shield class="h-10 w-10 text-muted-foreground/40 mx-auto mb-4" />
      <h3 class="font-mono font-semibold text-foreground mb-2">
        No repositories synced
      </h3>
      <p class="text-sm text-muted-foreground mb-6 max-w-md mx-auto">
        Sync your public repositories right away via your GitHub login, or add
        an optional PAT in Settings to include private repositories.
      </p>
      <div class="flex items-center justify-center gap-3">
        <Button
          variant="outline"
          size="sm"
          as-child
          class="rounded-sm border-border font-mono text-xs"
        >
          <NuxtLink to="/settings">Add PAT</NuxtLink>
        </Button>
        <Button
          size="sm"
          class="rounded-sm bg-primary text-primary-foreground hover:bg-primary/90 font-mono text-xs gap-2"
          :disabled="syncing"
          @click="syncRepos"
        >
          <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': syncing }" />
          Sync Repos
        </Button>
      </div>
    </div>

    <!-- No search match -->
    <div
      v-else-if="filteredRepos.length === 0"
      class="text-center py-12 border border-border rounded-sm bg-card text-xs text-muted-foreground font-mono"
    >
      No repositories match the active filters.
    </div>

    <!-- Repo list -->
    <div v-else class="space-y-2.5">
      <div
        v-for="repo in filteredRepos"
        :key="repo.id"
        class="rounded-sm border border-border bg-card transition-colors duration-200 hover:border-primary/40"
      >
        <div
          class="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div class="flex items-center gap-3 min-w-0">
            <div
              class="shrink-0 h-9 w-9 rounded-sm border border-border bg-background flex items-center justify-center"
            >
              <GitBranch class="h-4 w-4 text-muted-foreground" />
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span
                  class="font-mono font-medium text-sm text-foreground truncate"
                >
                  {{ repo.fullName }}
                </span>
                <Badge
                  v-if="repo.isPrivate"
                  variant="outline"
                  class="rounded-sm text-[10px] px-1.5 py-0 border-border text-muted-foreground shrink-0 font-mono"
                >
                  private
                </Badge>
              </div>
              <div
                class="flex items-center gap-2.5 mt-0.5 text-xs font-mono text-muted-foreground"
              >
                <span v-if="repo.language">{{ repo.language }}</span>
                <span v-if="repo.pushedAt" class="tabular">
                  · pushed {{ formatRelative(repo.pushedAt) }}
                </span>
                <span v-if="repo.lastScan?.finishedAt" class="tabular">
                  · last {{ formatDate(repo.lastScan.finishedAt) }}
                </span>
              </div>
            </div>
          </div>

          <!-- Status + Direct Actions -->
          <div class="shrink-0 flex flex-wrap items-center gap-2">
            <template v-if="repo.lastScan?.summary">
              <div
                class="flex items-center gap-1.5 mr-1 text-xs font-mono tabular"
              >
                <span
                  v-if="repo.lastScan.summary.critical > 0"
                  class="text-[var(--sev-critical)] font-semibold"
                >
                  {{ repo.lastScan.summary.critical }}C
                </span>
                <span
                  v-if="repo.lastScan.summary.high > 0"
                  class="text-[var(--sev-high)] font-semibold"
                >
                  {{ repo.lastScan.summary.high }}H
                </span>
                <span
                  v-if="repo.lastScan.summary.medium > 0"
                  class="text-[var(--sev-medium)]"
                >
                  {{ repo.lastScan.summary.medium }}M
                </span>
                <span v-if="isRepoClean(repo)" class="text-[var(--sev-clean)]">
                  clean
                </span>
              </div>
            </template>

            <span
              v-else-if="isScanActive(repo)"
              class="text-xs text-primary font-mono animate-pulse mr-1"
            >
              scanning...
            </span>

            <Button
              v-if="repo.lastScan"
              variant="ghost"
              size="sm"
              class="rounded-sm font-mono text-xs text-muted-foreground hover:text-foreground px-2"
              title="Scan history"
              @click="openHistory(repo)"
            >
              <History class="h-3.5 w-3.5" />
            </Button>

            <Button
              v-if="repo.lastScan"
              variant="outline"
              size="sm"
              as-child
              class="rounded-sm border-border font-mono text-xs"
            >
              <NuxtLink :to="`/scans/${repo.lastScan.id}`">View →</NuxtLink>
            </Button>

            <Button
              size="sm"
              class="rounded-sm bg-primary/12 text-primary hover:bg-primary/20 border border-primary/35 font-mono text-xs gap-1.5"
              :disabled="scanningId === repo.id || isScanActive(repo)"
              @click="startScan(repo)"
            >
              <Play class="h-3 w-3" />
              {{ scanButtonLabel(repo) }}
            </Button>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- Scan History Sheet -->
  <Sheet :open="historyOpen" @update:open="historyOpen = $event">
    <SheetContent
      class="w-full sm:max-w-md border-border bg-background overflow-y-auto"
    >
      <SheetHeader class="border-b border-border pb-4">
        <SheetTitle class="font-mono text-sm">
          Scan History — {{ historyRepo?.fullName }}
        </SheetTitle>
        <SheetDescription class="font-mono text-xs">
          Recent inspections for this repository.
        </SheetDescription>
      </SheetHeader>

      <div class="py-4 space-y-2.5">
        <div v-if="historyLoading" class="space-y-2">
          <div
            v-for="i in 3"
            :key="i"
            class="h-16 rounded-sm border border-border bg-card animate-pulse"
          />
        </div>

        <p
          v-else-if="historyItems.length === 0"
          class="text-xs font-mono text-muted-foreground py-8 text-center"
        >
          No scan history found.
        </p>

        <NuxtLink
          v-for="item in historyItems"
          :key="item.id"
          :to="`/scans/${item.id}`"
          class="block border border-border bg-card p-3 rounded-sm hover:border-primary/40 transition-colors"
          @click="historyOpen = false"
        >
          <div class="flex items-center justify-between font-mono text-xs">
            <span class="text-foreground font-medium uppercase">
              {{ item.status }}
            </span>
            <div class="flex items-center gap-2 text-muted-foreground tabular">
              <span v-if="item.commitSha" class="text-primary">
                {{ item.commitSha.slice(0, 7) }}
              </span>
              <span class="inline-flex items-center gap-1">
                <Clock class="h-3 w-3" />
                {{ formatDate(item.createdAt) }}
              </span>
            </div>
          </div>
          <div
            v-if="item.summary"
            class="mt-2 flex flex-wrap items-center gap-2 font-mono text-[11px] tabular"
          >
            <span
              v-if="item.summary.critical > 0"
              class="text-[var(--sev-critical)]"
            >
              {{ item.summary.critical }}C
            </span>
            <span v-if="item.summary.high > 0" class="text-[var(--sev-high)]">
              {{ item.summary.high }}H
            </span>
            <span
              v-if="item.summary.medium > 0"
              class="text-[var(--sev-medium)]"
            >
              {{ item.summary.medium }}M
            </span>
            <span
              v-if="item.summary.total === 0"
              class="text-[var(--sev-clean)]"
            >
              clean
            </span>
            <span v-if="item.includeLlm" class="text-primary ml-auto">
              + llm
            </span>
          </div>
        </NuxtLink>
      </div>
    </SheetContent>
  </Sheet>

  <ScanLlmDialog
    :open="scanDialogOpen"
    :title="`Scan — ${pendingScanRepo?.name}`"
    :llm-model="llmModel"
    :disabled="scanningId === pendingScanRepo?.id"
    @update:open="scanDialogOpen = $event"
    @skip="pendingScanRepo && executeScan(pendingScanRepo, false)"
    @include="pendingScanRepo && executeScan(pendingScanRepo, true)"
  />
</template>

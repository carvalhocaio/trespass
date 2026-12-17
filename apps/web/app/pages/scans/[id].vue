<script setup lang="ts">
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  ExternalLink,
  Github,
  KeyRound,
  Loader2,
  Package,
  Play,
  Search,
  Sparkles,
  Square,
  X,
} from "lucide-vue-next";
import { toast } from "vue-sonner";

import { buildFixPrompt } from "@/lib/fix-prompt";
import type { IssueFinding } from "@/lib/github-issue";
import { buildIssueUrl, findingContainsSecret } from "@/lib/github-issue";

useHead({ title: "Scan Results — Trespass" });
definePageMeta({ middleware: ["auth"] });

const route = useRoute();
const { apiFetch } = useApi();

const POLL_INTERVAL_MS = 3000;
const ELAPSED_TICK_MS = 1000;

type Severity = "critical" | "high" | "medium" | "low" | "info";
type Category = IssueFinding["category"];

interface Finding extends IssueFinding {
  id: string;
  llmEnriched: boolean;
  remediation: string;
  severity: Severity;
}

interface ScanSummary {
  critical: number;
  filesScanned: number;
  high: number;
  info: number;
  llmEnriched: boolean;
  low: number;
  medium: number;
  total: number;
}

interface ProgressStep {
  detail: null | string;
  key: string;
  label: string;
  status: "done" | "error" | "running" | "warn";
}

interface Scan {
  error: string | null;
  finishedAt: string | null;
  id: string;
  progress: ProgressStep[] | null;
  repo: {
    defaultBranch?: string | null;
    fullName: string;
    htmlUrl: string | null;
  };
  repoId: string;
  startedAt: string | null;
  status: "cancelled" | "done" | "error" | "queued" | "running";
  summary: ScanSummary | null;
}

const notif = useNotification();
const { hasLlmKey, llmModel, loadLlmStatus } = useLlmStatus();
const { startScan } = useStartScan();

const scan = ref<Scan | null>(null);
const findings = ref<Finding[]>([]);
const loading = ref(true);
const expandedId = ref<string | null>(null);
const now = ref(Date.now());

const severityFilter = ref<Severity | "all">("all");
const categoryFilter = ref<Category | "all">("all");
const queryFilter = ref("");

let tickInterval: ReturnType<typeof setInterval> | null = null;

function notifyScanFinished(s: Scan): void {
  const repo = s.repo.fullName;
  if (s.status === "done") {
    const sum = s.summary;
    const body =
      sum && sum.total > 0
        ? `${sum.critical > 0 ? `${sum.critical} critical · ` : ""}${sum.high > 0 ? `${sum.high} high · ` : ""}${sum.total} finding${sum.total === 1 ? "" : "s"} found`
        : "No issues found — clean repository";
    notif.notify(`Scan complete — ${repo}`, body);
  } else if (s.status === "error") {
    notif.notify(`Scan failed — ${repo}`, s.error ?? "Unknown error");
  } else {
    notif.notify(`Scan stopped — ${repo}`, "The scan was cancelled");
  }
}

function isFinished(status: Scan["status"]): boolean {
  return status === "done" || status === "error" || status === "cancelled";
}

/** Loads the scan and its findings. Resolves `true` once the scan is over. */
async function loadScan(): Promise<boolean> {
  const res = await apiFetch<{ scan: Scan; findings: Finding[] }>(
    `/api/scans/${route.params.id}`
  );
  scan.value = res.scan;
  findings.value = res.findings;
  return isFinished(res.scan.status);
}

const polling = useScanPolling({
  intervalMs: POLL_INTERVAL_MS,
  poll: async () => {
    const finished = await loadScan();
    if (finished && scan.value) {
      notifyScanFinished(scan.value);
    }
    return finished;
  },
});

onMounted(async () => {
  tickInterval = setInterval(() => {
    now.value = Date.now();
  }, ELAPSED_TICK_MS);

  try {
    const finished = await loadScan();
    if (!finished) {
      polling.start();
      await notif.requestPermission();
    }
  } catch {
    toast.error("Failed to load scan");
  } finally {
    loading.value = false;
  }

  await loadLlmStatus();
});

onUnmounted(() => {
  polling.stop();
  if (tickInterval) {
    clearInterval(tickInterval);
    tickInterval = null;
  }
});

const rescanning = ref(false);
const stopping = ref(false);
const rescanDialogOpen = ref(false);

async function stopScan() {
  if (!scan.value) {
    return;
  }
  stopping.value = true;
  try {
    await apiFetch(`/api/scans/${scan.value.id}`, { method: "DELETE" });
    polling.stop();
    toast.success("Scan stopped");
    await loadScan().catch(() => {
      /* the header will pick up the latest state on next mount */
    });
  } catch {
    toast.error("Failed to stop scan");
  } finally {
    stopping.value = false;
  }
}

function rescan() {
  if (!scan.value) {
    return;
  }
  if (!hasLlmKey.value) {
    executeRescan(false);
    return;
  }
  rescanDialogOpen.value = true;
}

async function executeRescan(withLlm: boolean) {
  if (!scan.value) {
    return;
  }
  rescanning.value = true;
  rescanDialogOpen.value = false;
  const ok = await startScan(scan.value.repoId, withLlm);
  if (!ok) {
    rescanning.value = false;
  }
}

const issueFinding = ref<Finding | null>(null);
const issueDialogOpen = ref(false);

const issueRevealsSecret = computed(() =>
  issueFinding.value ? findingContainsSecret(issueFinding.value) : false
);

function openIssue(finding: Finding): void {
  if (!scan.value) {
    return;
  }
  issueFinding.value = finding;
  issueDialogOpen.value = true;
}

function publishIssue(): void {
  const finding = issueFinding.value;
  const repo = scan.value?.repo.fullName;
  issueDialogOpen.value = false;
  if (!(finding && repo)) {
    return;
  }
  const url = buildIssueUrl(finding, repo, `[Security] ${finding.title}`);
  window.open(url, "_blank", "noopener,noreferrer");
}

async function copyFixPrompt(finding: Finding): Promise<void> {
  if (!scan.value) {
    return;
  }
  const prompt = buildFixPrompt(scan.value.repo.fullName, finding);
  try {
    await navigator.clipboard.writeText(prompt);
    toast.success("Fix prompt copied to clipboard");
  } catch {
    toast.error("Could not access clipboard");
  }
}

function githubFileUrl(finding: Finding): string | null {
  if (!(scan.value?.repo.htmlUrl && finding.file)) {
    return null;
  }
  const branch = scan.value.repo.defaultBranch || "main";
  const lineHash = finding.line ? `#L${finding.line}` : "";
  return `${scan.value.repo.htmlUrl}/blob/${encodeURIComponent(branch)}/${finding.file}${lineHash}`;
}

const severityOrder: Severity[] = ["critical", "high", "medium", "low", "info"];
const categoryTabs: { id: Category | "all"; label: string }[] = [
  { id: "all", label: "all" },
  { id: "secret", label: "secrets" },
  { id: "dependency", label: "deps" },
  { id: "sast", label: "sast" },
  { id: "llm", label: "llm" },
];

const hasActiveFilters = computed(
  () =>
    severityFilter.value !== "all" ||
    categoryFilter.value !== "all" ||
    queryFilter.value.trim().length > 0
);

function clearFilters() {
  severityFilter.value = "all";
  categoryFilter.value = "all";
  queryFilter.value = "";
}

function toggleSeverityFilter(s: Severity) {
  severityFilter.value = severityFilter.value === s ? "all" : s;
}

const filteredFindings = computed(() => {
  const q = queryFilter.value.trim().toLowerCase();
  return findings.value.filter((f) => {
    if (severityFilter.value !== "all" && f.severity !== severityFilter.value) {
      return false;
    }
    if (categoryFilter.value !== "all" && f.category !== categoryFilter.value) {
      return false;
    }
    if (q) {
      const hay = `${f.title} ${f.file ?? ""} ${f.description}`.toLowerCase();
      if (!hay.includes(q)) {
        return false;
      }
    }
    return true;
  });
});

const findingsBySeverity = computed(() => {
  const out: Record<Severity, Finding[]> = {
    critical: [],
    high: [],
    medium: [],
    low: [],
    info: [],
  };
  for (const f of filteredFindings.value) {
    out[f.severity].push(f);
  }
  return out;
});

const categoryIcon: Record<Category, unknown> = {
  secret: KeyRound,
  dependency: Package,
  sast: Code2,
  llm: Sparkles,
};

const severityTone: Record<Severity, string> = {
  critical: "var(--sev-critical)",
  high: "var(--sev-high)",
  medium: "var(--sev-medium)",
  low: "var(--sev-low)",
  info: "var(--sev-info)",
};

function logDotClass(status: Scan["status"]): string {
  if (status === "running" || status === "queued") {
    return "bg-primary animate-[pulse-dot_1.6s_ease-in-out_infinite]";
  }
  if (status === "cancelled") {
    return "bg-[var(--sev-critical)]";
  }
  return "bg-[var(--sev-clean)]";
}

function elapsed(
  start: string | null,
  end: string | null,
  currentTime = Date.now()
): string {
  if (!start) {
    return "";
  }
  const s = new Date(start).getTime();
  const e = end ? new Date(end).getTime() : currentTime;
  const sec = Math.round((e - s) / 1000);
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
}
</script>

<template>
  <div class="container mx-auto px-4 py-8 max-w-5xl">
    <!-- Loading state -->
    <div v-if="loading" class="space-y-4">
      <nav
        aria-label="Breadcrumb"
        class="font-mono text-[11px] text-muted-foreground mb-1 flex items-center gap-1.5"
      >
        <NuxtLink
          to="/dashboard"
          class="hover:text-foreground transition-colors"
        >
          ~/dashboard
        </NuxtLink>
        <span aria-hidden="true">/</span>
        <span class="text-primary">inspection / loading</span>
      </nav>
      <div class="h-24 rounded-sm border border-border bg-card animate-pulse" />
      <div class="h-48 rounded-sm border border-border bg-card animate-pulse" />
    </div>

    <template v-else-if="scan">
      <!-- Scan header -->
      <div class="mb-8 space-y-5">
        <div
          class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4"
        >
          <div>
            <nav
              aria-label="Breadcrumb"
              class="font-mono text-[11px] text-muted-foreground mb-1 flex items-center gap-1.5"
            >
              <NuxtLink
                to="/dashboard"
                class="hover:text-foreground transition-colors"
              >
                ~/dashboard
              </NuxtLink>
              <span aria-hidden="true">/</span>
              <span class="text-primary">inspection / {{ scan.status }}</span>
            </nav>
            <h1
              class="font-display text-2xl font-bold tracking-tight text-foreground"
            >
              {{ scan.repo.fullName }}
            </h1>
            <div
              class="flex items-center gap-3 mt-1.5 text-xs font-mono text-muted-foreground tabular"
            >
              <span class="flex items-center gap-1">
                <Clock class="h-3.5 w-3.5" />
                {{ elapsed(scan.startedAt, scan.finishedAt, now) }}
              </span>
              <span v-if="scan.summary?.filesScanned">
                {{ scan.summary.filesScanned }}
                files scanned
              </span>
            </div>
          </div>

          <div class="flex items-center gap-2 w-full sm:w-auto sm:shrink-0">
            <Button
              v-if="scan.status === 'queued' || scan.status === 'running'"
              size="sm"
              variant="outline"
              class="rounded-sm border-destructive/40 text-destructive hover:bg-destructive/10 font-mono text-xs gap-1.5 flex-1 justify-center sm:flex-none"
              :disabled="stopping"
              @click="stopScan"
            >
              <Square class="h-3.5 w-3.5" />
              {{ stopping ? "Stopping..." : "Stop Scan" }}
            </Button>
            <Button
              size="sm"
              class="rounded-sm bg-primary/12 text-primary hover:bg-primary/20 border border-primary/35 font-mono text-xs gap-1.5 flex-1 justify-center sm:flex-none"
              :disabled="rescanning || scan.status === 'queued' || scan.status === 'running'"
              @click="rescan"
            >
              <Play class="h-3.5 w-3.5" />
              {{ rescanning ? "Starting..." : "Re-scan" }}
            </Button>
            <a
              v-if="scan.repo.htmlUrl"
              :href="scan.repo.htmlUrl"
              target="_blank"
              rel="noopener noreferrer"
              class="flex-1 sm:flex-none"
            >
              <Button
                variant="outline"
                size="sm"
                class="rounded-sm border-border font-mono text-xs gap-1.5 w-full justify-center sm:w-auto"
              >
                <ExternalLink class="h-3.5 w-3.5" />
                GitHub
              </Button>
            </a>
          </div>
        </div>

        <!-- Editorial Inspection Log -->
        <div
          v-if="scan.status === 'queued' || scan.status === 'running' || scan.status === 'cancelled' || (scan.status === 'done' && scan.progress?.length)"
          class="rounded-sm border border-border bg-card overflow-hidden font-mono text-xs"
        >
          <div
            class="flex items-center justify-between px-4 py-2.5 border-b border-border bg-background/60 text-[11px] text-muted-foreground"
          >
            <div class="flex items-center gap-2">
              <span
                class="h-2 w-2 rounded-full"
                :class="logDotClass(scan.status)"
              />
              <span>inspection log — {{ scan.repo.fullName }}</span>
            </div>
            <span class="tabular uppercase">{{ scan.status }}</span>
          </div>

          <div class="px-4 py-3.5 space-y-2">
            <div
              v-if="scan.status === 'queued'"
              class="flex items-center gap-2 text-muted-foreground"
            >
              <Loader2 class="h-3.5 w-3.5 animate-spin shrink-0 text-primary" />
              <span>Queued — awaiting runner...</span>
            </div>

            <div
              v-for="step in (scan.progress ?? [])"
              :key="step.key"
              class="flex items-start justify-between gap-4 leading-relaxed"
            >
              <div class="flex items-start gap-2 min-w-0">
                <span class="shrink-0 w-3.5 text-center mt-px">
                  <Loader2
                    v-if="step.status === 'running'"
                    class="h-3 w-3 animate-spin text-primary inline"
                  />
                  <CheckCircle2
                    v-else-if="step.status === 'done'"
                    class="h-3 w-3 text-[var(--sev-clean)] inline"
                  />
                  <AlertTriangle
                    v-else-if="step.status === 'warn'"
                    class="h-3 w-3 text-[var(--sev-medium)] inline"
                  />
                  <span v-else class="text-[var(--sev-critical)]">✗</span>
                </span>
                <span
                  :class="step.status === 'running' ? 'text-foreground' : 'text-muted-foreground'"
                >
                  {{ step.label }}
                </span>
              </div>
              <span
                v-if="step.detail"
                class="text-foreground/80 tabular shrink-0"
              >
                {{ step.detail }}
              </span>
            </div>

            <div
              v-if="scan.status === 'cancelled'"
              class="mt-2 pt-2.5 border-t border-dashed border-border flex items-center gap-2 text-[var(--sev-critical)]"
            >
              <span>✗</span>
              <span>Scan stopped by operator</span>
            </div>

            <div
              v-if="scan.status === 'done' && scan.summary"
              class="mt-2 pt-2.5 border-t border-dashed border-border flex flex-wrap items-center justify-between gap-2 tabular"
            >
              <span
                v-if="scan.summary.total === 0"
                class="text-[var(--sev-clean)] font-semibold"
              >
                ✓ All clear — zero findings
              </span>
              <span v-else class="text-foreground font-semibold">
                Complete · {{ scan.summary.total }} total finding{{ scan.summary.total === 1 ? "" : "s" }}
              </span>
              <span class="text-muted-foreground">
                {{ elapsed(scan.startedAt, scan.finishedAt, now) }}
              </span>
            </div>
          </div>
        </div>

        <!-- Error banner -->
        <div
          v-if="scan.status === 'error'"
          class="p-4 rounded-sm border border-[var(--sev-critical)]/35 bg-[var(--sev-critical)]/10"
        >
          <p
            class="text-sm font-medium text-[var(--sev-critical)] flex items-center gap-2"
          >
            <AlertTriangle class="h-4 w-4" />
            Scan failed
          </p>
          <p class="text-xs text-muted-foreground mt-1 font-mono">
            {{ scan.error }}
          </p>
        </div>

        <!-- Clickable Severity Breakdown Cards -->
        <div v-if="scan.summary" class="grid grid-cols-5 gap-2">
          <button
            v-for="s in severityOrder"
            :key="s"
            type="button"
            class="p-3 rounded-sm border text-center transition-colors"
            :style="{
              borderColor:
                severityFilter === s
                  ? severityTone[s]
                  : `color-mix(in srgb, ${severityTone[s]} 28%, transparent)`,
              backgroundColor:
                severityFilter === s
                  ? `color-mix(in srgb, ${severityTone[s]} 16%, transparent)`
                  : `color-mix(in srgb, ${severityTone[s]} 7%, transparent)`,
            }"
            @click="toggleSeverityFilter(s)"
          >
            <div
              class="text-2xl font-bold font-mono tabular"
              :style="{ color: severityTone[s] }"
            >
              {{ scan.summary[s] ?? 0 }}
            </div>
            <div
              class="text-[10px] uppercase font-mono text-muted-foreground mt-0.5"
            >
              {{ s }}
            </div>
          </button>
        </div>

        <div
          v-else-if="scan.status === 'done'"
          class="flex items-center gap-3 p-4 rounded-sm border border-[var(--sev-clean)]/30 bg-[var(--sev-clean)]/10"
        >
          <CheckCircle2 class="h-5 w-5 text-[var(--sev-clean)]" />
          <p class="text-sm font-medium text-foreground">
            No issues found — clean repository!
          </p>
        </div>
      </div>

      <!-- Filter Bar -->
      <div
        v-if="findings.length > 0"
        class="mb-6 border border-border bg-card p-3.5 rounded-sm space-y-3"
      >
        <div
          class="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between"
        >
          <div class="relative flex-1">
            <Search
              class="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none"
            />
            <Input
              v-model="queryFilter"
              placeholder="Filter by file path or title..."
              class="pl-9 rounded-sm font-mono text-xs bg-background border-border"
            />
          </div>

          <div
            class="flex flex-wrap items-center gap-1.5 font-mono text-[11px]"
          >
            <button
              v-for="cat in categoryTabs"
              :key="cat.id"
              type="button"
              class="px-2.5 py-1 rounded-sm border transition-colors"
              :class="
                categoryFilter === cat.id
                  ? 'border-primary/45 bg-primary/10 text-primary'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground'
              "
              @click="categoryFilter = cat.id"
            >
              {{ cat.label }}
            </button>
          </div>
        </div>

        <div
          class="flex items-center justify-between font-mono text-[11px] text-muted-foreground"
        >
          <span class="tabular">
            Showing {{ filteredFindings.length }} of
            {{ findings.length }}
            finding{{ findings.length === 1 ? "" : "s" }}
          </span>
          <button
            v-if="hasActiveFilters"
            type="button"
            class="inline-flex items-center gap-1 text-primary hover:underline"
            @click="clearFilters"
          >
            <X class="h-3 w-3" />
            clear filters
          </button>
        </div>
      </div>

      <!-- Findings by severity -->
      <div
        v-if="findings.length > 0 && filteredFindings.length === 0"
        class="border border-border bg-card rounded-sm p-8 text-center font-mono text-xs text-muted-foreground"
      >
        No findings match the active filters.
      </div>

      <div v-else-if="filteredFindings.length > 0" class="space-y-6">
        <div v-for="sev in severityOrder" :key="sev">
          <template v-if="findingsBySeverity[sev].length > 0">
            <div class="flex items-center gap-2.5 mb-2.5">
              <SeverityBadge :severity="sev" />
              <span class="text-xs text-muted-foreground font-mono tabular">
                {{ findingsBySeverity[sev].length }}
                finding{{ findingsBySeverity[sev].length > 1 ? "s" : "" }}
              </span>
            </div>

            <div class="space-y-2">
              <div
                v-for="f in findingsBySeverity[sev]"
                :key="f.id"
                class="rounded-sm border border-border bg-card overflow-hidden"
              >
                <button
                  type="button"
                  class="w-full p-4 flex items-start gap-3 text-left hover:bg-secondary/60 transition-colors"
                  @click="expandedId = expandedId === f.id ? null : f.id"
                >
                  <div
                    class="shrink-0 h-7 w-7 rounded-sm border flex items-center justify-center mt-0.5"
                    :style="{
                      color: severityTone[f.severity],
                      borderColor: `color-mix(in srgb, ${severityTone[f.severity]} 30%, transparent)`,
                      backgroundColor: `color-mix(in srgb, ${severityTone[f.severity]} 10%, transparent)`,
                    }"
                  >
                    <component
                      :is="categoryIcon[f.category]"
                      class="h-3.5 w-3.5"
                    />
                  </div>

                  <div class="flex-1 min-w-0">
                    <div class="flex items-center gap-2">
                      <span class="font-medium text-sm text-foreground">
                        {{ f.title }}
                      </span>
                      <Badge
                        v-if="f.llmEnriched"
                        variant="outline"
                        class="rounded-sm text-[10px] px-1.5 py-0 border-primary/35 text-primary shrink-0 font-mono"
                      >
                        AI
                      </Badge>
                    </div>
                    <div
                      v-if="f.file"
                      class="flex items-center gap-1 mt-0.5 text-xs font-mono text-muted-foreground tabular"
                    >
                      <Code2 class="h-3 w-3 shrink-0" />
                      <span class="truncate">
                        {{ f.file }}<span v-if="f.line">:{{ f.line }}</span>
                      </span>
                    </div>
                  </div>

                  <ChevronRight
                    class="shrink-0 h-4 w-4 text-muted-foreground transition-transform"
                    :class="{ 'rotate-90': expandedId === f.id }"
                  />
                </button>

                <!-- Expanded details -->
                <div
                  v-if="expandedId === f.id"
                  class="px-4 pb-4 space-y-3 border-t border-border"
                >
                  <p
                    class="text-sm text-muted-foreground pt-3 leading-relaxed whitespace-pre-line"
                  >
                    {{ f.description }}
                  </p>

                  <div
                    v-if="f.snippet"
                    class="rounded-sm bg-background border border-border overflow-hidden"
                  >
                    <div
                      class="px-3 py-1.5 border-b border-border flex items-center justify-between font-mono text-xs text-muted-foreground"
                    >
                      <span class="tabular">
                        {{ f.file }}<span v-if="f.line">:{{ f.line }}</span>
                      </span>
                      <a
                        v-if="githubFileUrl(f)"
                        :href="githubFileUrl(f) ?? '#'"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        <ExternalLink class="h-3 w-3" />
                        view on github
                      </a>
                    </div>
                    <pre
                      class="p-3 text-xs font-mono text-foreground whitespace-pre-wrap break-words leading-relaxed"
                    >{{ f.snippet }}</pre>
                  </div>
                  <div v-else-if="githubFileUrl(f)" class="text-xs font-mono">
                    <a
                      :href="githubFileUrl(f) ?? '#'"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-1.5 text-primary hover:underline"
                    >
                      <ExternalLink class="h-3 w-3" />
                      Open {{ f.file }} on GitHub
                    </a>
                  </div>

                  <div
                    class="p-3 rounded-sm bg-primary/8 border border-primary/25"
                  >
                    <p
                      class="text-[11px] font-mono text-primary mb-1 font-semibold tracking-wider"
                    >
                      REMEDIATION
                    </p>
                    <p class="text-sm text-foreground leading-relaxed">
                      {{ f.remediation }}
                    </p>
                  </div>

                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      class="rounded-sm gap-2 font-mono text-xs border-border text-foreground hover:border-primary/45 hover:text-primary"
                      @click.stop="copyFixPrompt(f)"
                    >
                      <Copy class="h-3.5 w-3.5" />
                      Copy fix prompt
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      class="rounded-sm gap-2 font-mono text-xs border-border text-muted-foreground hover:text-foreground"
                      @click.stop="openIssue(f)"
                    >
                      <Github class="h-3.5 w-3.5" />
                      Open GitHub Issue
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          </template>
        </div>
      </div>
    </template>

    <!-- Error state -->
    <div
      v-else
      class="p-4 rounded-sm border border-destructive/35 bg-destructive/10"
    >
      <p class="text-sm font-medium text-destructive flex items-center gap-2">
        <AlertTriangle class="h-4 w-4" />
        Could not load this scan
      </p>
      <p class="text-xs text-muted-foreground mt-1">
        It may have been removed, or your session expired. Go back to the
        dashboard and try again.
      </p>
    </div>
  </div>

  <PublishIssueDialog
    :open="issueDialogOpen"
    :repo-full-name="scan?.repo.fullName ?? ''"
    :finding-title="issueFinding?.title ?? ''"
    :contains-secret="issueRevealsSecret"
    @update:open="issueDialogOpen = $event"
    @confirm="publishIssue"
  />

  <ScanLlmDialog
    :open="rescanDialogOpen"
    :title="`Re-scan — ${scan?.repo.fullName}`"
    :llm-model="llmModel"
    :disabled="rescanning"
    @update:open="rescanDialogOpen = $event"
    @skip="executeRescan(false)"
    @include="executeRescan(true)"
  />
</template>

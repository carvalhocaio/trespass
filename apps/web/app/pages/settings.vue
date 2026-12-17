<script setup lang="ts">
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Save,
  Trash2,
  Wifi,
} from "lucide-vue-next";
import { toast } from "vue-sonner";

useHead({ title: "Settings — Trespass" });
definePageMeta({ middleware: ["auth"] });

const { apiFetch } = useApi();

interface SecretsStatus {
  hasGithubOAuth: boolean;
  hasLlmKey: boolean;
  hasPat: boolean;
  llmModel: string | null;
  llmProvider: string | null;
}

interface TestResult {
  error?: string;
  login?: string;
  model?: string;
  ok: boolean;
  provider?: string;
}

const status = ref<SecretsStatus | null>(null);
const loadingStatus = ref(true);

const pat = ref("");
const showPat = ref(false);
const llmProvider = ref<"openai" | "anthropic" | "google">("openai");
const llmApiKey = ref("");
const llmModel = ref("");
const savingSecrets = ref(false);

const testingTarget = ref<"github" | "llm" | null>(null);
const deletingKind = ref<"github" | "llm" | null>(null);
const patTestResult = ref<TestResult | null>(null);
const llmTestResult = ref<TestResult | null>(null);
const hydrating = ref(false);

const defaultModels: Record<string, string> = {
  openai: "gpt-4.1-mini",
  anthropic: "claude-sonnet-4-6",
  google: "gemini-2.5-flash",
};

watch(llmProvider, (p) => {
  if (!hydrating.value) {
    llmModel.value = defaultModels[p] ?? "";
  }
});

const canSave = computed(() => {
  if (pat.value || llmApiKey.value) {
    return true;
  }
  if (!status.value?.hasLlmKey) {
    return false;
  }
  return (
    llmProvider.value !== status.value.llmProvider ||
    (llmModel.value.trim() !== "" && llmModel.value !== status.value.llmModel)
  );
});

async function fetchStatus() {
  hydrating.value = true;
  try {
    const res = await apiFetch<SecretsStatus>("/api/me/secrets/status");
    status.value = res;
    if (res.llmProvider) {
      llmProvider.value = res.llmProvider as typeof llmProvider.value;
    }
    if (res.llmModel) {
      llmModel.value = res.llmModel;
    } else if (!llmModel.value) {
      llmModel.value = defaultModels[llmProvider.value] ?? "";
    }
  } catch {
    toast.error("Failed to load settings");
  } finally {
    loadingStatus.value = false;
    hydrating.value = false;
  }
}

async function saveSecrets() {
  savingSecrets.value = true;
  try {
    const body: Record<string, string> = {};
    if (pat.value) {
      body.githubPat = pat.value;
    }
    if (llmApiKey.value) {
      body.llmProvider = llmProvider.value;
      body.llmApiKey = llmApiKey.value;
      body.llmModel = llmModel.value || defaultModels[llmProvider.value] || "";
    } else if (status.value?.hasLlmKey) {
      body.llmProvider = llmProvider.value;
      body.llmModel = llmModel.value || defaultModels[llmProvider.value] || "";
    }

    await apiFetch("/api/me/secrets", { method: "PUT", body });

    toast.success("Settings saved");
    pat.value = "";
    llmApiKey.value = "";
    patTestResult.value = null;
    llmTestResult.value = null;
    await fetchStatus();
  } catch {
    toast.error("Failed to save settings");
  } finally {
    savingSecrets.value = false;
  }
}

async function testConnection(target: "github" | "llm") {
  testingTarget.value = target;
  try {
    const res = await apiFetch<TestResult>("/api/me/secrets/test", {
      method: "POST",
      body: { target },
    });
    if (target === "github") {
      patTestResult.value = res;
      if (res.ok) {
        toast.success(`GitHub PAT valid (@${res.login})`);
      } else {
        toast.error(res.error ?? "GitHub PAT test failed");
      }
    } else {
      llmTestResult.value = res;
      if (res.ok) {
        toast.success(`LLM ready (${res.provider}/${res.model})`);
      } else {
        toast.error(res.error ?? "LLM test failed");
      }
    }
  } catch {
    toast.error("Connection test failed");
  } finally {
    testingTarget.value = null;
  }
}

async function removeSecret(kind: "github" | "llm") {
  deletingKind.value = kind;
  try {
    await apiFetch(`/api/me/secrets/${kind}`, { method: "DELETE" });
    if (kind === "github") {
      patTestResult.value = null;
      toast.success("GitHub PAT removed");
    } else {
      llmTestResult.value = null;
      llmApiKey.value = "";
      toast.success("LLM configuration removed");
    }
    await fetchStatus();
  } catch {
    toast.error("Failed to remove credential");
  } finally {
    deletingKind.value = null;
  }
}

onMounted(fetchStatus);
</script>

<template>
  <div class="container mx-auto px-4 py-8 max-w-5xl">
    <div class="mb-8 border-b border-border pb-5">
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
        <span class="text-primary">settings</span>
      </nav>
      <h1
        class="font-display text-2xl font-bold tracking-tight text-foreground"
      >
        Credentials &amp; Model
      </h1>
      <p class="text-sm text-muted-foreground mt-1">
        Configure your GitHub PAT and optional LLM reviewer. All secrets are
        encrypted at rest with AES-256-GCM.
      </p>
    </div>

    <div v-if="loadingStatus" class="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div class="h-56 rounded-sm border border-border bg-card animate-pulse" />
      <div class="h-56 rounded-sm border border-border bg-card animate-pulse" />
    </div>

    <form v-else class="space-y-6" @submit.prevent="saveSecrets">
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <!-- GitHub PAT -->
        <Card class="rounded-sm border-border">
          <CardHeader class="pb-3">
            <CardTitle class="font-mono text-sm flex items-center gap-2">
              <KeyRound class="h-4 w-4 text-primary" />
              GitHub Personal Access Token
            </CardTitle>
            <CardDescription class="text-xs">
              Optional — without a PAT, only public repositories are synced and
              scanned via your GitHub sign-in (5,000 req/h). Add a PAT with
              <code class="text-primary font-mono text-xs">repo</code>
              scope to include private repositories.
            </CardDescription>
          </CardHeader>
          <CardContent class="space-y-3">
            <div
              v-if="!status?.hasPat && status?.hasGithubOAuth"
              class="flex items-center gap-2 p-2.5 rounded-sm border border-border bg-background/60 text-muted-foreground text-xs font-mono"
            >
              Public-only mode active (GitHub OAuth) — add a PAT to sync and
              scan private repositories.
            </div>
            <div
              v-if="status?.hasPat"
              class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-2.5 rounded-sm bg-[var(--sev-clean)]/10 border border-[var(--sev-clean)]/30 text-[var(--sev-clean)] text-xs font-mono"
            >
              <span class="flex items-center gap-2">
                <Lock class="h-3.5 w-3.5 shrink-0" />
                PAT configured — enter a new value to replace
              </span>
              <div class="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="h-7 px-2 rounded-sm font-mono text-[11px] border-border bg-background text-foreground"
                  :disabled="testingTarget === 'github'"
                  @click="testConnection('github')"
                >
                  <Loader2
                    v-if="testingTarget === 'github'"
                    class="h-3 w-3 mr-1 animate-spin"
                  />
                  <Wifi v-else class="h-3 w-3 mr-1" />
                  Test
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="h-7 px-2 rounded-sm font-mono text-[11px] border-destructive/40 bg-background text-destructive hover:bg-destructive/10"
                  :disabled="deletingKind === 'github'"
                  @click="removeSecret('github')"
                >
                  <Trash2 class="h-3 w-3 mr-1" />
                  Remove
                </Button>
              </div>
            </div>

            <div
              v-if="patTestResult"
              class="flex items-center gap-2 p-2 rounded-sm border text-xs font-mono"
              :class="
              patTestResult.ok
                ? 'border-[var(--sev-clean)]/35 bg-[var(--sev-clean)]/10 text-[var(--sev-clean)]'
                : 'border-[var(--sev-critical)]/35 bg-[var(--sev-critical)]/10 text-[var(--sev-critical)]'
            "
            >
              <CheckCircle2
                v-if="patTestResult.ok"
                class="h-3.5 w-3.5 shrink-0"
              />
              <span v-if="patTestResult.ok">
                Connected as @{{ patTestResult.login }}
              </span>
              <span v-else>{{ patTestResult.error }}</span>
            </div>

            <Label
              for="github-pat"
              class="text-[11px] font-mono text-muted-foreground"
            >
              TOKEN
            </Label>
            <div class="relative">
              <Input
                id="github-pat"
                v-model="pat"
                :type="showPat ? 'text' : 'password'"
                placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
                autocomplete="off"
                spellcheck="false"
                class="rounded-sm bg-background border-border font-mono text-sm pr-10"
              />
              <button
                type="button"
                :aria-label="showPat ? 'Hide token' : 'Show token'"
                class="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"
                @click="showPat = !showPat"
              >
                <EyeOff v-if="showPat" class="h-4 w-4" />
                <Eye v-else class="h-4 w-4" />
              </button>
            </div>
          </CardContent>
        </Card>

        <!-- LLM config -->
        <Card class="rounded-sm border-border">
          <CardHeader class="pb-3">
            <CardTitle class="font-mono text-sm flex items-center gap-2">
              <KeyRound class="h-4 w-4 text-primary" />
              LLM Configuration
              <Badge
                variant="outline"
                class="rounded-sm text-[10px] px-1.5 py-0 border-primary/35 text-primary"
              >
                optional
              </Badge>
            </CardTitle>
            <CardDescription class="text-xs">
              Enables AI-powered code review on flagged files. Change provider
              or model anytime without re-entering your API key.
            </CardDescription>
          </CardHeader>
          <CardContent class="space-y-4">
            <div
              v-if="status?.hasLlmKey"
              class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 p-2.5 rounded-sm bg-[var(--sev-clean)]/10 border border-[var(--sev-clean)]/30 text-[var(--sev-clean)] text-xs font-mono"
            >
              <span class="flex items-center gap-2 truncate">
                <Lock class="h-3.5 w-3.5 shrink-0" />
                Configured: {{ status.llmProvider }} / {{ status.llmModel }}
              </span>
              <div class="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="h-7 px-2 rounded-sm font-mono text-[11px] border-border bg-background text-foreground"
                  :disabled="testingTarget === 'llm'"
                  @click="testConnection('llm')"
                >
                  <Loader2
                    v-if="testingTarget === 'llm'"
                    class="h-3 w-3 mr-1 animate-spin"
                  />
                  <Wifi v-else class="h-3 w-3 mr-1" />
                  Test
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  class="h-7 px-2 rounded-sm font-mono text-[11px] border-destructive/40 bg-background text-destructive hover:bg-destructive/10"
                  :disabled="deletingKind === 'llm'"
                  @click="removeSecret('llm')"
                >
                  <Trash2 class="h-3 w-3 mr-1" />
                  Remove
                </Button>
              </div>
            </div>

            <div
              v-if="llmTestResult"
              class="flex items-center gap-2 p-2 rounded-sm border text-xs font-mono"
              :class="
              llmTestResult.ok
                ? 'border-[var(--sev-clean)]/35 bg-[var(--sev-clean)]/10 text-[var(--sev-clean)]'
                : 'border-[var(--sev-critical)]/35 bg-[var(--sev-critical)]/10 text-[var(--sev-critical)]'
            "
            >
              <CheckCircle2
                v-if="llmTestResult.ok"
                class="h-3.5 w-3.5 shrink-0"
              />
              <span v-if="llmTestResult.ok">
                Verified {{ llmTestResult.provider }} /
                {{ llmTestResult.model }}
              </span>
              <span v-else>{{ llmTestResult.error }}</span>
            </div>

            <div class="space-y-1.5">
              <Label class="text-[11px] font-mono text-muted-foreground">
                PROVIDER
              </Label>
              <div class="flex gap-2">
                <button
                  v-for="p in ['openai', 'anthropic', 'google']"
                  :key="p"
                  type="button"
                  class="px-3 py-1.5 rounded-sm border text-xs font-mono transition-colors"
                  :class="
                  llmProvider === p
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground'
                "
                  @click="llmProvider = p as typeof llmProvider"
                >
                  {{ p }}
                </button>
              </div>
            </div>

            <div class="space-y-1.5">
              <Label
                for="llm-key"
                class="text-[11px] font-mono text-muted-foreground"
              >
                API KEY
              </Label>
              <Input
                id="llm-key"
                v-model="llmApiKey"
                type="password"
                :placeholder="status?.hasLlmKey ? 'Leave blank to keep existing key' : 'sk-...'"
                autocomplete="off"
                spellcheck="false"
                class="rounded-sm bg-background border-border font-mono text-sm"
              />
            </div>

            <div class="space-y-1.5">
              <Label
                for="llm-model"
                class="text-[11px] font-mono text-muted-foreground"
              >
                MODEL
              </Label>
              <Input
                id="llm-model"
                v-model="llmModel"
                type="text"
                :placeholder="defaultModels[llmProvider]"
                class="rounded-sm bg-background border-border font-mono text-sm"
              />
            </div>
          </CardContent>
        </Card>
      </div>

      <div class="flex justify-end pt-4 border-t border-border">
        <Button
          type="submit"
          class="w-full sm:w-auto px-6 rounded-sm bg-primary text-primary-foreground hover:bg-primary/90 font-mono text-xs gap-2"
          :disabled="savingSecrets || !canSave"
        >
          <Save class="h-3.5 w-3.5" />
          {{ savingSecrets ? "Saving..." : "Save Settings" }}
        </Button>
      </div>
    </form>
  </div>
</template>

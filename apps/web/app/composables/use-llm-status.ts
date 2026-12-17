interface LlmStatusResponse {
  hasGithubOAuth?: boolean;
  hasLlmKey: boolean;
  hasPat?: boolean;
  llmModel: string | null;
}

/**
 * Loads configured credential/model flags (`hasLlmKey`, `hasPat`, `hasGithubOAuth`)
 * used across dashboard and scan controls. Optional context: failure keeps scans
 * usable without surfacing spurious errors.
 */
export function useLlmStatus() {
  const { apiFetch } = useApi();

  const hasLlmKey = ref(false);
  const hasPat = ref(false);
  const hasGithubOAuth = ref(false);
  const statusLoaded = ref(false);
  const llmModel = ref<string | null>(null);

  async function loadLlmStatus(): Promise<void> {
    try {
      const status = await apiFetch<LlmStatusResponse>(
        "/api/me/secrets/status"
      );
      hasLlmKey.value = status.hasLlmKey;
      hasPat.value = Boolean(status.hasPat);
      hasGithubOAuth.value = Boolean(status.hasGithubOAuth);
      llmModel.value = status.llmModel;
    } catch {
      hasLlmKey.value = false;
      hasPat.value = false;
      hasGithubOAuth.value = false;
      llmModel.value = null;
    } finally {
      statusLoaded.value = true;
    }
  }

  return {
    hasLlmKey,
    hasPat,
    hasGithubOAuth,
    statusLoaded,
    llmModel,
    loadLlmStatus,
  };
}

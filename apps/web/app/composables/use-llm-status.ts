interface LlmStatusResponse {
  hasLlmKey: boolean;
  llmModel: string | null;
}

/**
 * Whether the user configured an LLM key, used to decide if a scan may offer
 * the AI review step. The status is optional context: a failure keeps the
 * scan flow working without LLM, so it never surfaces an error to the user.
 */
export function useLlmStatus() {
  const { apiFetch } = useApi();

  const hasLlmKey = ref(false);
  const llmModel = ref<string | null>(null);

  async function loadLlmStatus(): Promise<void> {
    try {
      const status = await apiFetch<LlmStatusResponse>(
        "/api/me/secrets/status"
      );
      hasLlmKey.value = status.hasLlmKey;
      llmModel.value = status.llmModel;
    } catch {
      hasLlmKey.value = false;
      llmModel.value = null;
    }
  }

  return { hasLlmKey, llmModel, loadLlmStatus };
}

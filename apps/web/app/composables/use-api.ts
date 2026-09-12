/** Options accepted by `$fetch`, minus the parts `apiFetch` owns. */
type ApiFetchOptions = Omit<
  NonNullable<Parameters<typeof $fetch<unknown, string>>[1]>,
  "baseURL" | "credentials"
>;

/**
 * Thin wrapper around `$fetch` for the Trespass API: it owns the base URL and
 * the credentialed request, so pages only deal with paths (`/api/repos`).
 */
export function useApi() {
  const {
    public: { serverUrl },
  } = useRuntimeConfig();

  async function apiFetch<T>(
    path: string,
    options?: ApiFetchOptions
  ): Promise<T> {
    return await $fetch<T, string>(`${serverUrl}${path}`, {
      ...options,
      credentials: "include",
    });
  }

  return { apiFetch };
}

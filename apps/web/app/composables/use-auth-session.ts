/**
 * Single entry point for the Better-Auth session.
 *
 * Every call site must go through here: `useSession()` without `useFetch`
 * resolves only in the browser, which renders a signed-out UI on the server
 * and then flips after hydration. Handing Better-Auth Nuxt's `useFetch` makes
 * the session part of the SSR payload instead.
 */

/**
 * Session fetcher passed to Better-Auth. It adds the two things Better-Auth
 * cannot know about: the browser has to send its cookie cross-origin, and
 * during SSR the incoming cookie must be forwarded by hand — Nuxt only does
 * that automatically for same-origin requests.
 */
function fetchSession(url: string, options?: Record<string, unknown>) {
  return useFetch(url, {
    ...options,
    credentials: "include",
    headers: useRequestHeaders(["cookie"]),
    // All call sites share this one source location, so Nuxt's
    // transform-generated key already de-dupes them — but that's an
    // accident of the transform. Pin it explicitly so the single in-flight
    // request survives this call being inlined or duplicated later.
    key: "auth-session",
  });
}

export async function useAuthSession() {
  const { $authClient } = useNuxtApp();
  const { data, error } = await $authClient.useSession(fetchSession);

  return { session: data, error };
}

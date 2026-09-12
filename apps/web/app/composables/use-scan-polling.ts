import { isForbiddenError, isUnauthorizedError } from "@/lib/http-error";
import { MAX_POLL_FAILURES, nextPollDelayMs } from "@/lib/polling";

export interface ScanPollingOptions {
  /** Delay between two healthy polls, in milliseconds. */
  intervalMs: number;
  /** Runs one poll. Resolve `true` when there is nothing left to poll. */
  poll: () => Promise<boolean>;
}

/**
 * Drives the "live updates" of a running scan.
 *
 * Polling is bounded on purpose: a failing request backs off exponentially
 * and, once the failure budget is spent, polling stops and the user is told
 * so instead of silently looking at stale data forever. The timer is always
 * released when the owning scope is disposed.
 */
export function useScanPolling({ intervalMs, poll }: ScanPollingOptions) {
  const { notify } = useNotification();

  const isPolling = ref(false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let consecutiveFailures = 0;

  function stop(): void {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    isPolling.value = false;
  }

  function schedule(): void {
    timer = setTimeout(tick, nextPollDelayMs(intervalMs, consecutiveFailures));
  }

  function handleFailure(error: unknown): boolean {
    consecutiveFailures++;

    if (isUnauthorizedError(error)) {
      notify("Session expired", "Sign in again to resume live updates.");
      return true;
    }
    if (isForbiddenError(error)) {
      notify("Access denied", "You no longer have access to this scan.");
      return true;
    }
    if (consecutiveFailures >= MAX_POLL_FAILURES) {
      notify("Live updates stopped", "Reload the page to keep following.");
      return true;
    }
    return false;
  }

  async function tick(): Promise<void> {
    try {
      const finished = await poll();
      consecutiveFailures = 0;
      if (finished) {
        stop();
        return;
      }
    } catch (error) {
      if (handleFailure(error)) {
        stop();
        return;
      }
    }

    // The scope may have been disposed while the poll was in flight.
    if (isPolling.value) {
      schedule();
    }
  }

  function start(): void {
    if (isPolling.value) {
      return;
    }
    isPolling.value = true;
    consecutiveFailures = 0;
    schedule();
  }

  onScopeDispose(stop);

  return { isPolling: readonly(isPolling), start, stop };
}

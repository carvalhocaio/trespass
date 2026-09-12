/** Timing rules shared by the polling composables. */

/** Consecutive failures tolerated before polling is given up on. */
export const MAX_POLL_FAILURES = 5;

/** Upper bound of the exponential backoff, as a multiple of the base delay. */
const MAX_BACKOFF_FACTOR = 8;

/**
 * Delay before the next poll. Healthy polling keeps the base interval; every
 * consecutive failure doubles it, capped at `MAX_BACKOFF_FACTOR` so a failing
 * API is not hammered while the failure budget is spent.
 */
export function nextPollDelayMs(
  baseDelayMs: number,
  consecutiveFailures: number
): number {
  if (consecutiveFailures <= 0) {
    return baseDelayMs;
  }
  const factor = Math.min(2 ** consecutiveFailures, MAX_BACKOFF_FACTOR);
  return baseDelayMs * factor;
}

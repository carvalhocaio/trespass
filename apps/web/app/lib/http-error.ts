/** Narrowing helpers for errors thrown by `$fetch` (ofetch `FetchError`). */

/**
 * Extracts the HTTP status from an unknown rejection value. `$fetch` exposes
 * it as `statusCode`, while a raw `Response` uses `status`.
 */
export function getErrorStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  if ("statusCode" in error && typeof error.statusCode === "number") {
    return error.statusCode;
  }
  if ("status" in error && typeof error.status === "number") {
    return error.status;
  }
  return null;
}

/**
 * True when the request failed because the session is gone or invalid.
 * 401 only — 403 is authorization (e.g. a bad GitHub PAT), not
 * authentication, and telling the user to sign in again would be wrong.
 */
export function isUnauthorizedError(error: unknown): boolean {
  return getErrorStatus(error) === 401;
}

/** True when the request was authenticated but denied (e.g. wrong scope). */
export function isForbiddenError(error: unknown): boolean {
  return getErrorStatus(error) === 403;
}

import type { ErrorEvent } from "@sentry/node";
import {
  captureException as sentryCaptureException,
  captureMessage as sentryCaptureMessage,
  flush as sentryFlush,
  init as sentryInit,
} from "@sentry/node";
import { env } from "@trespass/env/server";

// Request fields that may carry GitHub PATs, the AES key, session cookies, or
// user-submitted secrets. They must never leave the process.
const SENSITIVE_HEADERS = new Set(["authorization", "cookie", "set-cookie"]);
const REDACTED = "[redacted]";

// Matches secret shapes that could end up interpolated into an error message
// or stack trace (GitHub PATs, the 64-char hex AES key, JWTs) — a last line
// of defense beyond request/cookie/body scrubbing above.
const SECRET_PATTERNS = [
  /gh[pousr]_[A-Za-z0-9]{36,}/g,
  /github_pat_[A-Za-z0-9_]{22,}/g,
  /\b[a-f0-9]{64}\b/gi,
  /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
];

function redactSecrets(text: string): string {
  return SECRET_PATTERNS.reduce(
    (acc, pattern) => acc.replace(pattern, REDACTED),
    text
  );
}

let initialized = false;

function redactHeaders(
  headers: Record<string, string>
): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    sanitized[name] = SENSITIVE_HEADERS.has(name.toLowerCase())
      ? REDACTED
      : value;
  }
  return sanitized;
}

function redactExceptionMessages(event: ErrorEvent): void {
  for (const exception of event.exception?.values ?? []) {
    if (exception.value) {
      exception.value = redactSecrets(exception.value);
    }
  }
  if (event.message) {
    event.message = redactSecrets(event.message);
  }
}

export function sanitizeEvent(event: ErrorEvent): ErrorEvent {
  redactExceptionMessages(event);

  const { request } = event;
  if (!request) {
    return event;
  }
  if (request.headers) {
    request.headers = redactHeaders(request.headers);
  }
  // Drop request cookies and body wholesale — safest against leaking secrets.
  request.cookies = undefined;
  request.data = undefined;
  return event;
}

/**
 * Initializes Sentry error capture when a DSN is configured. No-ops (returns
 * `false`) when `SENTRY_DSN` is unset so dev/test/CI never emit events.
 */
export function initSentry(): boolean {
  if (initialized) {
    return true;
  }
  const dsn = env.SENTRY_DSN;
  if (!dsn) {
    return false;
  }
  sentryInit({
    dsn,
    // Error capture only — no tracing, no profiling.
    tracesSampleRate: 0,
    // Never attach PII (IP, headers, cookies) automatically.
    sendDefaultPii: false,
    beforeSend: (event) => sanitizeEvent(event),
  });
  initialized = true;
  return true;
}

export function captureException(err: unknown): void {
  if (!initialized) {
    return;
  }
  sentryCaptureException(err);
}

export function captureMessage(message: string): void {
  if (!initialized) {
    return;
  }
  sentryCaptureMessage(message);
}

/**
 * Flushes buffered events before the process exits. Resolves immediately when
 * Sentry was never initialized.
 */
export function flushSentry(timeoutMs: number): Promise<boolean> {
  if (!initialized) {
    return Promise.resolve(true);
  }
  return sentryFlush(timeoutMs);
}

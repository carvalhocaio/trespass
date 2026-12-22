import type { ErrorEvent } from "@sentry/node";
import {
  captureException as sentryCaptureException,
  captureMessage as sentryCaptureMessage,
  flush as sentryFlush,
  init as sentryInit,
} from "@sentry/node";
import { env } from "@trespass/env/server";

import { REDACTED, redactSecrets } from "./redact";

// Request fields that may carry GitHub PATs, the AES key, session cookies, or
// user-submitted secrets. They must never leave the process.
const SENSITIVE_HEADERS = new Set(["authorization", "cookie", "set-cookie"]);

export interface SentryCaptureContext {
  extra?: Record<string, unknown>;
  tags?: Record<string, string>;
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

function redactExtra(extra: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(extra)) {
    sanitized[key] = typeof value === "string" ? redactSecrets(value) : value;
  }
  return sanitized;
}

export function sanitizeEvent(event: ErrorEvent): ErrorEvent {
  redactExceptionMessages(event);
  if (event.extra) {
    event.extra = redactExtra(event.extra);
  }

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
    environment: env.NODE_ENV,
    release: `trespass@${process.env.npm_package_version ?? "1.17.4"}`,
    // Error capture only — no tracing, no profiling.
    tracesSampleRate: 0,
    // Never attach PII (IP, headers, cookies) automatically.
    sendDefaultPii: false,
    beforeSend: (event) => sanitizeEvent(event),
  });
  initialized = true;
  return true;
}

export function captureException(
  err: unknown,
  context?: SentryCaptureContext
): void {
  if (!initialized) {
    return;
  }
  if (context) {
    sentryCaptureException(err, context);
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

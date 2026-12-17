interface FetchErrorShape {
  data?: unknown;
  message?: unknown;
  statusMessage?: unknown;
}

/**
 * Extracts a human-readable error message from a `$fetch` / `ofetch` error
 * payload, falling back cleanly when no structured message is available.
 */
export function readApiErrorMessage(err: unknown, fallback: string): string {
  if (typeof err !== "object" || err === null) {
    return fallback;
  }

  const shape = err as FetchErrorShape;
  const { data, statusMessage, message } = shape;

  if (typeof data === "string" && data.trim().length > 0) {
    return data.trim();
  }

  if (typeof data === "object" && data !== null) {
    const record = data as Record<string, unknown>;
    if (
      typeof record.message === "string" &&
      record.message.trim().length > 0
    ) {
      return record.message.trim();
    }
    if (typeof record.error === "string" && record.error.trim().length > 0) {
      return record.error.trim();
    }
  }

  if (typeof statusMessage === "string" && statusMessage.trim().length > 0) {
    return statusMessage.trim();
  }

  if (typeof message === "string" && message.trim().length > 0) {
    return message.trim();
  }

  return fallback;
}

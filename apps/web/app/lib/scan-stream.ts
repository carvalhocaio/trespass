export interface ScanStreamPayload {
  commitSha?: string | null;
  error?: string | null;
  finishedAt?: string | null;
  progress?: {
    detail: null | string;
    key: string;
    label: string;
    status: "done" | "error" | "running" | "warn";
  }[];
  startedAt?: string | null;
  status: "cancelled" | "done" | "error" | "queued" | "running";
  summary?: {
    critical: number;
    filesScanned: number;
    high: number;
    info: number;
    llmEnriched: boolean;
    low: number;
    medium: number;
    total: number;
  } | null;
}

const VALID_SCAN_STATUSES = new Set<ScanStreamPayload["status"]>([
  "queued",
  "running",
  "done",
  "error",
  "cancelled",
]);

/**
 * Returns true when a streamed scan status is terminal.
 */
export function isTerminalStatus(status: ScanStreamPayload["status"]): boolean {
  return status === "done" || status === "error" || status === "cancelled";
}

/**
 * Safely parses an SSE `snapshot` or `progress` JSON payload.
 */
export function parseScanStreamEvent(raw: string): ScanStreamPayload | null {
  try {
    const parsed = JSON.parse(raw) as Partial<ScanStreamPayload> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.status !== "string" ||
      !VALID_SCAN_STATUSES.has(parsed.status as ScanStreamPayload["status"])
    ) {
      return null;
    }
    return parsed as ScanStreamPayload;
  } catch {
    return null;
  }
}

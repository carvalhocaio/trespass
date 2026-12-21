export interface ScanProgressStep {
  detail: null | string;
  key: string;
  label: string;
  status: "done" | "error" | "running" | "warn";
}

export interface ScanSummaryEvent {
  critical: number;
  filesScanned: number;
  high: number;
  info: number;
  llmEnriched: boolean;
  low: number;
  medium: number;
  total: number;
}

export interface ScanProgressEvent {
  commitSha?: string | null;
  error?: string | null;
  finishedAt?: string | null;
  progress?: ScanProgressStep[];
  startedAt?: string | null;
  status: "cancelled" | "done" | "error" | "queued" | "running";
  summary?: ScanSummaryEvent | null;
}

type ScanListener = (event: ScanProgressEvent) => void;

const listenersByScan = new Map<string, Set<ScanListener>>();

/**
 * Returns true once a scan has reached a terminal state.
 */
export function isTerminalScanStatus(
  status: ScanProgressEvent["status"]
): boolean {
  return status === "done" || status === "error" || status === "cancelled";
}

/**
 * Broadcasts a live progress/status update to all SSE subscribers for a scan.
 */
export function emitScanUpdate(scanId: string, event: ScanProgressEvent): void {
  const listeners = listenersByScan.get(scanId);
  if (!listeners) {
    return;
  }
  for (const listener of listeners) {
    listener(event);
  }
}

/**
 * Registers a listener for live updates of a scan and returns an unsubscribe function.
 */
export function subscribeScanUpdates(
  scanId: string,
  listener: ScanListener
): () => void {
  let listeners = listenersByScan.get(scanId);
  if (!listeners) {
    listeners = new Set();
    listenersByScan.set(scanId, listeners);
  }
  listeners.add(listener);

  return () => {
    const current = listenersByScan.get(scanId);
    if (!current) {
      return;
    }
    current.delete(listener);
    if (current.size === 0) {
      listenersByScan.delete(scanId);
    }
  };
}

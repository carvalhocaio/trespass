import {
  isTerminalStatus,
  parseScanStreamEvent,
  type ScanStreamPayload,
} from "@/lib/scan-stream";

export interface UseScanStreamOptions {
  onComplete: (payload: ScanStreamPayload) => void | Promise<void>;
  onFallback: () => void;
  onUpdate: (payload: ScanStreamPayload) => void;
}

/**
 * Subscribes to `/api/scans/:id/stream` via Server-Sent Events and falls back
 * cleanly to polling if the browser lacks EventSource or the stream errors.
 */
export function useScanStream(options: UseScanStreamOptions) {
  const {
    public: { serverUrl },
  } = useRuntimeConfig();

  const mode = ref<"idle" | "live" | "polling">("idle");
  let source: EventSource | null = null;

  function stop(): void {
    if (source) {
      source.close();
      source = null;
    }
  }

  function handleMessage(raw: string): void {
    const payload = parseScanStreamEvent(raw);
    if (!payload) {
      return;
    }
    options.onUpdate(payload);
    if (isTerminalStatus(payload.status)) {
      stop();
      Promise.resolve(options.onComplete(payload)).catch(() => undefined);
    }
  }

  function start(scanId: string): void {
    stop();
    if (typeof EventSource === "undefined") {
      mode.value = "polling";
      options.onFallback();
      return;
    }

    mode.value = "live";
    const es = new EventSource(`${serverUrl}/api/scans/${scanId}/stream`, {
      withCredentials: true,
    });
    source = es;

    es.addEventListener("snapshot", (ev) => {
      handleMessage((ev as MessageEvent<string>).data);
    });
    es.addEventListener("progress", (ev) => {
      handleMessage((ev as MessageEvent<string>).data);
    });
    es.onerror = () => {
      stop();
      mode.value = "polling";
      options.onFallback();
    };
  }

  onScopeDispose(stop);

  return { mode: readonly(mode), start, stop };
}

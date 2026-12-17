import { vi } from "vitest";

/**
 * Stateful fake for the object returned by `createDb()`, purpose-built for
 * `runScan` in `apps/server/src/services/scanner/index.ts`.
 *
 * Unlike the simple `makeChain` helper, this tracks real state:
 * - every `insert(finding).values(row)` is pushed into `findings`
 * - every `update(scan).set(patch).where(...)` merges `patch` into `scanRow`
 *   (and records `progress` snapshots)
 * - `select(...).from(scan)` reflects the CURRENT scan status (so cancellation
 *   can be triggered mid-run via `setScanStatus`)
 * - `select(...).from(finding)` returns the real tracked findings
 *
 * The scanner imports `finding` and `scan` from `@trespass/db/schema/app` and
 * passes those references to `.from()`, `insert()` and `update()`. The schema
 * module mock must return objects carrying a `__table` marker so the fake can
 * tell the two tables apart (identity coupling is avoided because a `vi.mock`
 * factory cannot reference imported values).
 */

function tableKind(table: unknown): "finding" | "scan" | "unknown" {
  const marker = (table as { __table?: string } | null | undefined)?.__table;
  if (marker === "scan") {
    return "scan";
  }
  if (marker === "finding") {
    return "finding";
  }
  return "unknown";
}

type Severity = "critical" | "high" | "info" | "low" | "medium";

export interface TrackedScan {
  error: null | string;
  finishedAt?: Date;
  progress: unknown[];
  startedAt?: Date;
  status: string;
  summary: unknown;
}

export interface TrackedFinding {
  category: string;
  file: null | string;
  llmEnriched: boolean;
  severity: Severity;
  title: string;
  [key: string]: unknown;
}

export interface ScannerDbMock {
  db: {
    insert: ReturnType<typeof vi.fn>;
    select: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  getFindings(): TrackedFinding[];
  getScan(): TrackedScan;
  insert: ReturnType<typeof vi.fn>;
  progress: unknown[][];
  select: ReturnType<typeof vi.fn>;
  setScanRows(rows: { status: string }[]): void;
  setScanStatus(status: string): void;
  update: ReturnType<typeof vi.fn>;
}

/**
 * Creates a fresh stateful fake. `initialStatus` seeds the tracked scan row
 * (the scanner immediately overwrites it with "running").
 */
export function createScannerDbMock(initialStatus = "running"): ScannerDbMock {
  const findings: TrackedFinding[] = [];
  const scanRow: TrackedScan = {
    status: initialStatus,
    progress: [],
    summary: null,
    error: null,
  };
  const progressHistory: unknown[][] = [];
  // When set, the next `select(...).from(scan)` resolves to this exact array
  // (consumed once). Lets a test force the `row === undefined` path.
  let scanRowsOverride: { status: string }[] | null = null;

  const select = vi.fn(() => {
    let fromTable: unknown;
    const chain = {
      from(table: unknown) {
        fromTable = table;
        return chain;
      },
      where() {
        return chain;
      },
      limit() {
        return chain;
      },
      // biome-ignore lint/suspicious/noThenProperty: intentional thenable so the select chain is directly awaitable
      then(
        onFulfilled: (value: unknown) => unknown,
        onRejected?: (reason: unknown) => unknown
      ) {
        let result: unknown[];
        const kind = tableKind(fromTable);
        if (kind === "scan") {
          if (scanRowsOverride) {
            result = scanRowsOverride;
            scanRowsOverride = null;
          } else {
            result = [{ status: scanRow.status }];
          }
        } else if (kind === "finding") {
          result = findings.map((f) => ({ severity: f.severity }));
        } else {
          result = [];
        }
        return Promise.resolve(result).then(onFulfilled, onRejected);
      },
    };
    return chain;
  });

  const insert = vi.fn((table: unknown) => ({
    values: vi.fn((rowOrRows: TrackedFinding | TrackedFinding[]) => {
      if (tableKind(table) === "finding") {
        if (Array.isArray(rowOrRows)) {
          findings.push(...rowOrRows);
        } else {
          findings.push(rowOrRows);
        }
      }
      return Promise.resolve(undefined);
    }),
  }));

  const update = vi.fn((table: unknown) => ({
    set: vi.fn((patch: Partial<TrackedScan>) => ({
      where: vi.fn(() => {
        if (tableKind(table) === "scan") {
          Object.assign(scanRow, patch);
          if (patch.progress) {
            progressHistory.push(patch.progress);
          }
        }
        return Promise.resolve(undefined);
      }),
    })),
  }));

  return {
    db: { select, insert, update },
    select,
    insert,
    update,
    progress: progressHistory,
    getScan: () => scanRow,
    getFindings: () => findings,
    setScanStatus: (status: string) => {
      scanRow.status = status;
    },
    setScanRows: (rows: { status: string }[]) => {
      scanRowsOverride = rows;
    },
  };
}

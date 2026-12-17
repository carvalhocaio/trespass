import { vi } from "vitest";

/**
 * Chainable DB mock: every builder method returns the same chain object.
 * The chain is a thenable — awaiting it resolves to `resolved`, regardless
 * of which method was called last (some routes omit a final `.limit()`).
 *
 * @param resolved - value the chain resolves to when awaited (default `[]`).
 */
export function makeChain(resolved: unknown = []) {
  const chain: Record<string, unknown> = {};
  const self = () => chain;
  chain.from = vi.fn(self);
  chain.where = vi.fn(self);
  chain.leftJoin = vi.fn(self);
  chain.orderBy = vi.fn(self);
  chain.limit = vi.fn(self);
  const promise = Promise.resolve(resolved);
  // biome-ignore lint/suspicious/noThenProperty: intentional thenable so any chain is directly awaitable
  chain.then = promise.then.bind(promise);
  return chain;
}

/**
 * Builds an awaitable object (resolves `value`) carrying extra methods.
 * Used for `insert().values()` and `update().set().where()` which routes
 * either await directly or chain a terminal `.returning()` onto.
 */
function makeAwaitable<T>(value: T, extra: Record<string, unknown>) {
  const promise = Promise.resolve(value);
  return {
    ...extra,
    // biome-ignore lint/suspicious/noThenProperty: intentional thenable so the builder is directly awaitable
    then: promise.then.bind(promise),
  };
}

export interface DbMockConfig {
  /** Value resolved by `insert(...).values(...).returning()`. */
  insertReturning?: unknown[];
  /**
   * Results for consecutive `select()` chains, consumed in order.
   * The first `select()` resolves to `selectResults[0]`, and so on.
   * When the queue is exhausted, further chains resolve to `[]`.
   */
  selectResults?: unknown[][];
  /** Value resolved by `update(...).set(...).where(...).returning()`. */
  updateReturning?: unknown[];
}

/**
 * Creates an object shaped like `createDb()`'s return, with `vi.fn` spies
 * for `select` / `insert` / `update`. Inner builder methods are stable
 * across calls so tests can assert their call arguments.
 */
export function createDbMock(config: DbMockConfig = {}) {
  const selectQueue = [...(config.selectResults ?? [])];
  const insertReturning = config.insertReturning ?? [];
  const updateReturning = config.updateReturning ?? [];

  const select = vi.fn(() => {
    const next = selectQueue.length > 0 ? selectQueue.shift() : [];
    return makeChain(next);
  });

  const insertReturningFn = vi.fn().mockResolvedValue(insertReturning);
  const onConflictDoUpdate = vi.fn().mockResolvedValue(undefined);
  const insertValues = vi.fn(() =>
    makeAwaitable(undefined, {
      returning: insertReturningFn,
      onConflictDoUpdate,
    })
  );
  const insert = vi.fn(() => ({ values: insertValues }));

  const updateReturningFn = vi.fn().mockResolvedValue(updateReturning);
  const updateWhere = vi.fn(() =>
    makeAwaitable(undefined, { returning: updateReturningFn })
  );
  const updateSet = vi.fn(() => ({ where: updateWhere }));
  const update = vi.fn(() => ({ set: updateSet }));

  const deleteWhere = vi.fn().mockResolvedValue(undefined);
  const del = vi.fn(() => ({ where: deleteWhere }));

  const execute = vi.fn().mockResolvedValue(undefined);

  // The transaction callback receives the same client, so `selectResults` is
  // consumed as one continuous queue across the whole request.
  const client = {
    select,
    selectDistinctOn: select,
    insert,
    update,
    delete: del,
    execute,
  };
  const transaction = vi.fn((run: (tx: typeof client) => unknown) =>
    run(client)
  );

  return {
    ...client,
    transaction,
    insertValues,
    insertReturningFn,
    onConflictDoUpdate,
    updateSet,
    updateWhere,
    updateReturningFn,
    deleteWhere,
  };
}

export type DbMock = ReturnType<typeof createDbMock>;

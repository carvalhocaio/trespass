import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "./schema";

const { poolArgs, MockPool } = vi.hoisted(() => {
  const capturedArgs: unknown[] = [];
  class MockPoolImpl {
    config: unknown;
    constructor(config: unknown) {
      this.config = config;
      capturedArgs.push(config);
    }
  }
  return { poolArgs: capturedArgs, MockPool: MockPoolImpl };
});

const { drizzleCalls, DRIZZLE_RESULT } = vi.hoisted(() => {
  const calls: unknown[][] = [];
  return { drizzleCalls: calls, DRIZZLE_RESULT: { __brand: "drizzle-db" } };
});

vi.mock("pg", () => ({ Pool: MockPool }));

vi.mock("drizzle-orm/node-postgres", () => ({
  drizzle: (...args: unknown[]) => {
    drizzleCalls.push(args);
    return DRIZZLE_RESULT;
  },
}));

vi.mock("@trespass/env/server", () => ({
  env: { DATABASE_URL: "postgres://user:pass@localhost:5432/trespass" },
}));

describe("db/createDb", () => {
  beforeEach(() => {
    poolArgs.length = 0;
    drizzleCalls.length = 0;
    vi.resetModules();
  });

  it("creates a Pool with the configured connection settings", async () => {
    await import("./index");
    expect(poolArgs).toHaveLength(1);
    expect(poolArgs[0]).toEqual({
      connectionString: "postgres://user:pass@localhost:5432/trespass",
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
  });

  it("returns the drizzle instance built from the pool and schema", async () => {
    const { createDb } = await import("./index");
    const db = createDb();

    expect(db).toBe(DRIZZLE_RESULT);
    expect(drizzleCalls).toHaveLength(1);

    const [poolArg, optionsArg] = drizzleCalls[0];
    expect(poolArg).toBeInstanceOf(MockPool);

    const passedSchema = (optionsArg as { schema: Record<string, unknown> })
      .schema;
    expect(Object.keys(passedSchema).sort()).toEqual(
      Object.keys(schema).sort()
    );
    expect(passedSchema).toHaveProperty("user");
  });

  it("reuses the same pool across multiple createDb calls", async () => {
    const { createDb } = await import("./index");
    createDb();
    createDb();

    expect(poolArgs).toHaveLength(1);
    expect(drizzleCalls).toHaveLength(2);
    expect(drizzleCalls[0][0]).toBe(drizzleCalls[1][0]);
  });
});

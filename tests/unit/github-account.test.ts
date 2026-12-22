import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDbMock, type DbMock } from "../helpers/db-mock";

const dbHolder = vi.hoisted(() => ({ db: null as unknown as DbMock }));

vi.mock("@trespass/db", () => ({
  createDb: vi.fn(() => dbHolder.db),
}));

import { findGitHubAccountId } from "@server/lib/github-account";

describe("unit: github-account", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the local account row id of the user's GitHub login", async () => {
    dbHolder.db = createDbMock({ selectResults: [[{ id: "acc-1" }]] });

    expect(await findGitHubAccountId("user-1")).toBe("acc-1");
    expect(dbHolder.db.select).toHaveBeenCalledTimes(1);
  });

  it("returns null when the user has no GitHub account", async () => {
    dbHolder.db = createDbMock({ selectResults: [[]] });

    expect(await findGitHubAccountId("user-1")).toBeNull();
  });
});

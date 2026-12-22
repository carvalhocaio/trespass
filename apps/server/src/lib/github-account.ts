import { createDb } from "@trespass/db";
import { account } from "@trespass/db/schema/auth";
import { and, eq } from "drizzle-orm";

const GITHUB_PROVIDER_ID = "github";

/**
 * Looks up the local Better-Auth account row id of the user's GitHub login.
 * Better-Auth 1.7 selects accounts by this id (`accountId`), not by provider.
 */
export async function findGitHubAccountId(
  userId: string
): Promise<string | null> {
  const db = createDb();
  const [row] = await db
    .select({ id: account.id })
    .from(account)
    .where(
      and(
        eq(account.userId, userId),
        eq(account.providerId, GITHUB_PROVIDER_ID)
      )
    )
    .limit(1);
  return row?.id ?? null;
}

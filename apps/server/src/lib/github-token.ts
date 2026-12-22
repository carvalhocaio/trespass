import { auth } from "@trespass/auth";
import { createCrypto } from "@trespass/crypto";
import { env } from "@trespass/env/server";
import { findGitHubAccountId } from "./github-account";

const crypto = createCrypto(env.SECRET_ENCRYPTION_KEY);

export type GitHubTokenSource = "pat" | "oauth";

export interface ResolvedGitHubToken {
  source: GitHubTokenSource;
  token: string;
}

/**
 * Fetches the decrypted GitHub OAuth access token managed by Better-Auth.
 * Returns null if the user has no linked GitHub OAuth account or token lookup fails.
 */
export async function getGitHubOAuthToken(
  userId: string,
  headers?: Headers
): Promise<string | null> {
  try {
    const accountId = await findGitHubAccountId(userId);
    if (!accountId) {
      return null;
    }
    const result = await auth.api.getAccessToken({
      body: { accountId, userId },
      headers,
    });
    if (result?.accessToken) {
      return result.accessToken;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolves a GitHub token for a user, preferring an explicit PAT (which grants
 * access to private repos) and falling back to the login OAuth token (public repos only).
 */
export async function resolveGitHubToken(
  secret: { githubPatEnc?: string | null } | undefined,
  userId: string,
  headers?: Headers
): Promise<ResolvedGitHubToken | null> {
  if (secret?.githubPatEnc) {
    return { token: crypto.decrypt(secret.githubPatEnc), source: "pat" };
  }

  const oauthToken = await getGitHubOAuthToken(userId, headers);
  if (oauthToken) {
    return { token: oauthToken, source: "oauth" };
  }

  return null;
}

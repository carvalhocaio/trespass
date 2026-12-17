import { beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_ENV } from "../helpers/env-mock";

const authSpies = vi.hoisted(() => ({
  getAccessToken: vi.fn(),
}));

vi.mock("@trespass/auth", () => ({
  auth: {
    api: {
      getAccessToken: authSpies.getAccessToken,
    },
  },
}));

vi.mock("@trespass/env/server", () => ({ env: TEST_ENV }));

vi.mock("@trespass/crypto", () => ({
  createCrypto: vi.fn(() => ({
    encrypt: vi.fn((v: string) => `enc(${v})`),
    decrypt: vi.fn((v: string) => `dec(${v})`),
  })),
}));

import {
  getGitHubOAuthToken,
  resolveGitHubToken,
} from "@server/lib/github-token";

describe("unit: github-token", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("getGitHubOAuthToken returns accessToken when available", async () => {
    authSpies.getAccessToken.mockResolvedValue({ accessToken: "gho_abc" });

    const headers = new Headers({ cookie: "s=1" });
    const token = await getGitHubOAuthToken("user-1", headers);

    expect(token).toBe("gho_abc");
    expect(authSpies.getAccessToken).toHaveBeenCalledWith({
      body: { providerId: "github", userId: "user-1" },
      headers,
    });
  });

  it("getGitHubOAuthToken returns null when accessToken is empty or missing", async () => {
    authSpies.getAccessToken.mockResolvedValue({ accessToken: "" });
    expect(await getGitHubOAuthToken("user-1")).toBeNull();

    authSpies.getAccessToken.mockResolvedValue(null);
    expect(await getGitHubOAuthToken("user-1")).toBeNull();
  });

  it("getGitHubOAuthToken returns null when auth throws", async () => {
    authSpies.getAccessToken.mockRejectedValue(new Error("ACCOUNT_NOT_FOUND"));

    expect(await getGitHubOAuthToken("user-1")).toBeNull();
  });

  it("resolveGitHubToken prefers configured PAT over OAuth token", async () => {
    const resolved = await resolveGitHubToken(
      { githubPatEnc: "enc(pat)" },
      "user-1"
    );

    expect(resolved).toEqual({ token: "dec(enc(pat))", source: "pat" });
    expect(authSpies.getAccessToken).not.toHaveBeenCalled();
  });

  it("resolveGitHubToken falls back to OAuth token when PAT is absent", async () => {
    authSpies.getAccessToken.mockResolvedValue({ accessToken: "gho_fallback" });

    const resolved = await resolveGitHubToken(undefined, "user-1");

    expect(resolved).toEqual({ token: "gho_fallback", source: "oauth" });
  });

  it("resolveGitHubToken returns null when both PAT and OAuth token are unavailable", async () => {
    authSpies.getAccessToken.mockResolvedValue(null);

    const resolved = await resolveGitHubToken({ githubPatEnc: null }, "user-1");

    expect(resolved).toBeNull();
  });
});

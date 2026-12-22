import { expect, test } from "@playwright/test";

const LOGIN_URL_RE = /\/login$/;

test.describe("Auth guards and API endpoints", () => {
  test("redirects unauthenticated /dashboard visit to /login", async ({
    page,
  }) => {
    await page.goto("/dashboard");
    await expect(page).toHaveURL(LOGIN_URL_RE);
    await expect(
      page.getByRole("heading", { name: "Authenticate" })
    ).toBeVisible();
  });

  test("redirects unauthenticated /settings visit to /login", async ({
    page,
  }) => {
    await page.goto("/settings");
    await expect(page).toHaveURL(LOGIN_URL_RE);
  });

  test("rejects unauthenticated GET /api/repos with 401", async ({
    request,
  }) => {
    const response = await request.get("/api/repos");
    expect(response.status()).toBe(401);
  });

  test("serves GET /health with 200 { ok: true }", async ({ request }) => {
    const response = await request.get("/health");
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  test("serves GET /ready via Hono (200 or 503, never 404/500)", async ({
    request,
  }) => {
    const response = await request.get("/ready");
    expect([200, 503]).toContain(response.status());
    const body = await response.json();
    expect(body).toEqual({ ok: response.status() === 200 });
  });
});

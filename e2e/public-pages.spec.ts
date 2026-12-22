import { expect, type Page, test } from "@playwright/test";

const VERSION_RE = /^\s*v\d+\.\d+\.\d+\s*$/;

function trackPageErrors(page: Page): Error[] {
  const errors: Error[] = [];
  page.on("pageerror", (err) => errors.push(err));
  return errors;
}

test.describe("Public pages", () => {
  test("renders landing page with branding, navigation, and footer", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.goto("/");

    await expect(page.getByRole("link", { name: "TRESPASS" })).toBeVisible();
    const headerNav = page.locator("header nav");
    await expect(
      headerNav.getByRole("link", { name: "Dashboard" })
    ).toBeVisible();
    await expect(headerNav.getByRole("link", { name: "About" })).toBeVisible();
    await expect(
      headerNav.getByRole("link", { name: "Contributing" })
    ).toBeVisible();

    const footer = page.locator("footer");
    await expect(footer.getByRole("link", { name: "about" })).toBeVisible();
    await expect(
      footer.getByRole("link", { name: "contributing" })
    ).toBeVisible();
    await expect(footer.getByRole("link", { name: "github" })).toBeVisible();
    await expect(page.getByTestId("app-version")).toHaveText(VERSION_RE);

    expect(errors).toEqual([]);
  });

  test("renders /about with updated scanner coverage badges", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.goto("/about");

    await expect(
      page.getByRole("heading", { name: "About Trespass" })
    ).toBeVisible();
    await expect(page.getByText("33 patterns + entropy")).toBeVisible();
    await expect(page.getByText("25 rules · CWE / OWASP")).toBeVisible();
    await expect(page.getByText("9 rules · zero API key")).toBeVisible();
    await expect(page.getByTestId("app-version")).toHaveText(VERSION_RE);

    expect(errors).toEqual([]);
  });

  test("renders /contributing with setup commands and OSS links", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.goto("/contributing");

    await expect(
      page.getByRole("heading", { name: "Contributing to Trespass" })
    ).toBeVisible();
    await expect(page.getByText("pnpm dev")).toBeVisible();
    await expect(
      page.locator('a[href*="template=false_positive.yml"]')
    ).toBeVisible();
    await expect(
      page.locator('a[href*="template=rule_request.yml"]')
    ).toBeVisible();
    await expect(
      page.locator('a[href*="security/advisories/new"]')
    ).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("renders /login with GitHub OAuth CTA", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.goto("/login");

    await expect(
      page.getByRole("heading", { name: "Authenticate" })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "[ continue with github ]" })
    ).toBeEnabled();

    expect(errors).toEqual([]);
  });
});

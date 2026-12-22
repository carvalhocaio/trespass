import { expect, test } from "@playwright/test";

const LIGHT_CLASS_RE = /light/;
const DARK_CLASS_RE = /dark/;
const ABOUT_URL_RE = /\/about$/;
const CONTRIBUTING_URL_RE = /\/contributing$/;
const HOME_URL_RE = /\/$/;

test.describe("Theme toggle and client navigation", () => {
  test("toggles between obsidian and washi themes and persists across reload", async ({
    page,
  }) => {
    await page.goto("/");

    const toggleToLight = page.getByRole("button", {
      name: "obsidian — switch to Washi light theme",
    });
    await expect(toggleToLight).toBeVisible();
    await toggleToLight.click();

    await expect(page.locator("html")).toHaveClass(LIGHT_CLASS_RE);
    const toggleToDark = page.getByRole("button", {
      name: "washi — switch to Obsidian dark theme",
    });
    await expect(toggleToDark).toBeVisible();

    await page.reload();
    await expect(page.locator("html")).toHaveClass(LIGHT_CLASS_RE);
    await expect(toggleToDark).toBeVisible();

    await toggleToDark.click();
    await expect(page.locator("html")).toHaveClass(DARK_CLASS_RE);
    await expect(toggleToLight).toBeVisible();
  });

  test("navigates between /, /about, and /contributing via header links", async ({
    page,
  }) => {
    await page.goto("/");
    const nav = page.locator("header nav");

    await nav.getByRole("link", { name: "About" }).click();
    await expect(page).toHaveURL(ABOUT_URL_RE);
    await expect(
      page.getByRole("heading", { name: "About Trespass" })
    ).toBeVisible();

    await nav.getByRole("link", { name: "Contributing" }).click();
    await expect(page).toHaveURL(CONTRIBUTING_URL_RE);
    await expect(
      page.getByRole("heading", { name: "Contributing to Trespass" })
    ).toBeVisible();

    await page.getByRole("link", { name: "TRESPASS" }).click();
    await expect(page).toHaveURL(HOME_URL_RE);
  });
});

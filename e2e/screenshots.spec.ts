import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const OUT = resolve("docs/screenshots");
mkdirSync(OUT, { recursive: true });

const VIEWPORTS = [
  { name: "outer", width: 466, height: 678 },
  { name: "inner", width: 951, height: 669 },
] as const;

const THEMES = ["light", "dark"] as const;
const SCREENS = [
  { tab: "today", hash: "#/today" },
  { tab: "workouts", hash: "#/workouts" },
  { tab: "money", hash: "#/money" },
] as const;

async function openHub(page: Page, theme: "light" | "dark", hash: string): Promise<void> {
  await page.addInitScript((forced) => {
    localStorage.setItem("duo-hub-theme", forced);
  }, theme);
  await page.clock.install({ time: new Date("2027-01-01T14:10:00.000Z") });
  await page.goto(`/${hash}`);
  await expect(page.locator("h1").first()).toBeVisible();
}

for (const viewport of VIEWPORTS) {
  for (const theme of THEMES) {
    for (const screen of SCREENS) {
      test(`${screen.tab} ${theme} ${viewport.name}`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await openHub(page, theme, screen.hash);
        await page.screenshot({
          path: resolve(OUT, `${screen.tab}-${theme}-${viewport.name}.png`),
          fullPage: false,
        });
      });
    }
  }
}

test("today strike-through and next highlight", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "light", "#/today");
  await expect(page.locator(".li.done .n", { hasText: "Wake" })).toBeVisible();
  await expect(page.locator(".li.next .n", { hasText: "Sample Strength" })).toBeVisible();
  await expect(page.getByText("NEXT")).toBeVisible();
});

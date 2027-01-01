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

const MORNING = new Date("2027-03-18T13:10:00.000Z");
const AFTERNOON = new Date("2027-03-18T20:20:00.000Z");

async function openHub(page: Page, theme: "light" | "dark", hash: string, time = MORNING): Promise<void> {
  await page.addInitScript((forced) => {
    localStorage.setItem("duo-hub-theme", forced);
    localStorage.setItem(
      "duo-hub-settings",
      JSON.stringify({ theme: forced, haptics: false, textSize: "default", defaultTab: "automatic" }),
    );
  }, theme);
  await page.clock.install({ time });
  await page.goto(`/${hash}`);
  await expect(page.locator("h1").first()).toBeVisible();
}

for (const viewport of VIEWPORTS) {
  for (const theme of THEMES) {
    for (const screen of SCREENS) {
      test(`${screen.tab} ${theme} ${viewport.name}`, async ({ page }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await openHub(page, theme, screen.hash);
        if (viewport.name === "inner" && screen.tab === "today") {
          await expect(page.locator("[data-today-layout='list-detail']")).toBeVisible();
          await expect(page.locator("[data-today-detail='weather']")).toBeVisible();
        }
        await page.screenshot({
          path: resolve(OUT, `${screen.tab}-${theme}-${viewport.name}.png`),
          fullPage: false,
        });
      });
    }
  }
}

for (const theme of THEMES) {
  test(`today ${theme} portrait`, async ({ page }) => {
    await page.setViewportSize({ width: 669, height: 951 });
    await openHub(page, theme, "#/today");
    await page.screenshot({
      path: resolve(OUT, `today-${theme}-portrait.png`),
      fullPage: false,
    });
  });
}

test("today before 7 AM outer light", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "light", "#/today", MORNING);
  await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
  await expect(page.locator(".kicker", { hasText: "Weather" }).first()).toBeVisible();
  await expect(page.locator(".kicker", { hasText: "Workout" })).toHaveCount(0);
  await page.screenshot({ path: resolve(OUT, "today-before-7-light-outer.png"), fullPage: false });
});

test("today after 7 AM outer dark", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "dark", "#/today", AFTERNOON);
  await expect(page.locator(".kicker", { hasText: "Today At A Glance" })).toBeVisible();
  await expect(page.locator(".hdr", { hasText: "Schedule" })).toHaveCount(0);
  await page.screenshot({ path: resolve(OUT, "today-after-7-dark-outer.png"), fullPage: false });
});

test("workout sheet outer light", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "light", "#/workouts");
  await page.locator("[data-action='open-exercise']", { hasText: "Sample seated row" }).click();
  await expect(page.locator(".sheet")).toBeVisible();
  await expect(page.getByText("Setup:")).toBeVisible();
  await page.screenshot({ path: resolve(OUT, "workout-sheet-light-outer.png"), fullPage: false });
});

test("money overview outer dark", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "dark", "#/money");
  await expect(page.getByRole("heading", { name: "Money" })).toBeVisible();
  await page.screenshot({ path: resolve(OUT, "money-overview-dark-outer.png"), fullPage: false });
});

test("settings inner light", async ({ page }) => {
  await page.setViewportSize({ width: 951, height: 669 });
  await openHub(page, "light", "#/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await expect(page.getByText("Live Preview")).toBeVisible();
  await page.screenshot({ path: resolve(OUT, "settings-light-inner.png"), fullPage: false });
});

test("settings outer light", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "light", "#/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  await page.locator("[data-action='settings-cat'][data-cat='grok']").click();
  await expect(page.getByRole("link", { name: "Open Grok" })).toHaveAttribute("href", "https://grok.com/");
  await page.screenshot({ path: resolve(OUT, "settings-light-outer.png"), fullPage: false });
});

test("today strike-through and current highlight", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "light", "#/schedule");
  await expect(page.locator(".li.done .n", { hasText: "Wake" })).toBeVisible();
  await expect(page.locator(".li.current .n", { hasText: "Sample Strength" })).toBeVisible();
  await expect(page.getByText("NOW", { exact: true })).toBeVisible();
});

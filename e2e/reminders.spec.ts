import { expect, test, type Page } from "@playwright/test";

const MORNING = new Date("2027-03-18T13:10:00.000Z");

async function openHub(page: Page, hash: string, theme: "light" | "dark" = "light"): Promise<void> {
  await page.addInitScript((t) => {
    localStorage.setItem("duo-hub-theme", t);
    localStorage.setItem(
      "duo-hub-settings",
      JSON.stringify({ theme: t, haptics: false, textSize: "default", defaultTab: "automatic", highContrast: false }),
    );
  }, theme);
  await page.clock.install({ time: MORNING });
  await page.goto(`/${hash}`);
  await expect(page.locator("h1").first()).toBeVisible();
}

test("Today tab shows 3-reminder preview that links to Reminders tab", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 800 });
  await openHub(page, "#/today");
  await expect(page.locator(".reminders-card")).toContainText("Sample: Pay credit card");
  const openBtn = page.locator("button[data-action='tab'][data-tab='reminders']", { hasText: "See All" });
  await expect(openBtn).toBeVisible();
  await openBtn.click();
  await expect(page.locator("h1").first()).toHaveText("Reminders");
});

test("Reminders tab: rail order, check-off strikes whole row, add agenda with Added by you, work note saves locally", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 850 });
  await openHub(page, "#/reminders");

  // Rail has Reminders right after Schedule
  const tabs = await page.locator("nav button[data-action='tab']").evaluateAll((els) =>
    els.map((e) => e.getAttribute("data-tab")),
  );
  expect(tabs.indexOf("reminders")).toBe(tabs.indexOf("schedule") + 1);

  // Checking off removes the reminder from Today's incomplete reminders.
  const firstCheck = page.locator("[data-action='rem-toggle']").first();
  const id = await firstCheck.getAttribute("data-id");
  await firstCheck.click();
  await expect(page.locator('[data-reminder-row="' + id + '"]')).toHaveCount(0);
  await expect(page.locator(".rem-card")).not.toContainText("Shopping ·");
  await expect(page.locator(".rem-card")).not.toContainText("Upcoming ·");
  const doneAgenda = page.locator(".rem-agenda-row.done").first();
  const decorations = await doneAgenda.locator(".rem-strike").evaluateAll((els) => els.map((e) => getComputedStyle(e).textDecorationLine));
  expect(decorations.length).toBeGreaterThan(0);
  expect(decorations.every((d) => d.includes("line-through"))).toBe(true);

  // Add manual agenda item -> shows Added by you
  await page.locator("[data-action='agenda-open-add']").first().click();
  await page.locator("form[data-action='agenda-submit-form'] input[name='title']").fill("Verify barracks roster");
  await page.locator("form[data-action='agenda-submit-form'] textarea[name='details']").fill("Room B check");
  await page.locator("form[data-action='agenda-submit-form'] button[type='submit']").click();
  await expect(page.locator(".rem-agenda-row", { hasText: "Verify barracks roster" })).toBeVisible();
  await expect(page.locator(".rem-mine", { hasText: "Added by you" })).toBeVisible();

  // Work note local-first badge
  await page.locator("#work-note-textarea").fill("Morning brief went smoothly.");
  await expect(page.locator("#work-note-save-bar").getByText("Saved on phone · will sync")).toBeVisible();
});

test("Reminders tab unfolded landscape shows list-detail layout and 44px tap targets", async ({ page }) => {
  await page.setViewportSize({ width: 951, height: 669 });
  await openHub(page, "#/reminders", "dark");
  await expect(page.locator(".rem-wide, .split, .two, #work-note-textarea").first()).toBeVisible();
  const check = page.locator("[data-action='rem-toggle']").first();
  await expect.poll(async () => (await check.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expect.poll(async () => (await check.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(44);
});

import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

function item(title: string) {
  return { id: title, title, list: "Reminders", due: "2027-03-18", allDay: true, repeat: null, completed: false, notes: null };
}

async function setup(page: Page, mode: "newer" | "older" | "missing") {
  const snapshot = JSON.parse(readFileSync(new URL("../sample-snapshot.json", import.meta.url), "utf8"));
  snapshot.reminders = { status: "ok", updatedAt: "2027-03-18T12:00:00Z", shoppingCount: 0, items: [item("Sample saved reminder")] };
  const live = (title: string, updatedAt: string) => ({
    schemaVersion: 1, updatedAt, status: "ok", source: "apple-reminders", shoppingCount: 0,
    receivedAt: updatedAt, items: [item(title)],
  });
  const state: { live: ReturnType<typeof live> | null } = {
    live: mode === "missing" ? null
      : live("Sample live reminder", mode === "newer" ? "2027-03-18T13:00:00Z" : "2027-03-18T11:00:00Z"),
  };
  const queueReads: string[] = [];
  await page.clock.install({ time: new Date("2027-03-18T13:10:00.000Z") });
  await page.route("**/snapshot.json", (route) => route.fulfill({ json: snapshot }));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith("/api/queue/")) queueReads.push(path);
    if (path === "/api/state") {
      return route.fulfill({ json: {
        ok: true, serverTime: "2027-03-18T13:10:00.000Z", notes: [], manualItems: [], overrides: [],
        reminderChecks: [], createdReminders: [], remindersSnapshot: state.live,
      } });
    }
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/#/today");
  return { state, live, queueReads };
}

test("Today and Reminders show newer live reminders and pick up later changes", async ({ page }) => {
  const { state, live, queueReads } = await setup(page, "newer");
  await expect(page.getByText("Sample live reminder").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("Sample saved reminder")).toHaveCount(0);
  await page.locator('[data-action="tab"][data-tab="reminders"]').first().click();
  await expect(page.getByText("Sample live reminder").filter({ visible: true }).first()).toBeVisible();

  state.live = live("Sample updated reminder", "2027-03-18T13:05:00Z");
  await page.clock.runFor(61_000);
  await expect(page.getByText("Sample updated reminder").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("Sample live reminder")).toHaveCount(0);

  state.live = null;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText("Sample saved reminder").filter({ visible: true }).first()).toBeVisible();
  await page.locator('[data-action="tab"][data-tab="today"]').first().click();
  await expect(page.getByText("Sample saved reminder").filter({ visible: true }).first()).toBeVisible();
  expect(queueReads).toEqual([]);
});

for (const mode of ["older", "missing"] as const) {
  test("Today and Reminders use snapshot reminders when live reminders are " + mode, async ({ page }) => {
    await setup(page, mode);
    await page.waitForLoadState("networkidle");
    await expect(page.getByText("Sample saved reminder").filter({ visible: true }).first()).toBeVisible();
    await page.locator('[data-action="tab"][data-tab="reminders"]').first().click();
    await expect(page.getByText("Sample saved reminder").filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText("Sample live reminder")).toHaveCount(0);
  });
}

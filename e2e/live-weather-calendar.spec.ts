import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

async function setup(page: Page, options: { weatherFails?: boolean; calendar?: "newer" | "older" | "missing" } = {}) {
  const snapshot = JSON.parse(readFileSync(new URL("../sample-snapshot.json", import.meta.url), "utf8"));
  snapshot.today.weather = { high: "68°", low: "51°", summary: "Mostly cloudy (from the 7 AM brief)" };
  snapshot.today.glanceItems = [
    { id: "g1", short: "No calendar events today.", kind: "calendar", detail: { events: [{ title: "No calendar events today", when: "Today" }] } },
    { id: "g2", short: "Sample workout.", kind: "workout", detail: {} },
  ];
  const control = {
    weatherFails: options.weatherFails ?? false,
    weatherRequests: [] as string[],
    calendar: null as null | Record<string, unknown>,
  };
  if (options.calendar && options.calendar !== "missing") {
    const updatedAt = options.calendar === "newer" ? "2027-03-18T07:00:00-07:00" : "2027-03-18T04:00:00-07:00";
    control.calendar = {
      schemaVersion: 1, updatedAt, source: "apple-calendar", receivedAt: updatedAt,
      events: [
        { id: "e1", title: "Sample live appointment", calendar: "Home", start: "2027-03-18T10:00:00-07:00", end: "2027-03-18T11:00:00-07:00", allDay: false, location: "Sample clinic", notes: "Sample calendar note" },
        { id: "e2", title: "Sample live holiday", calendar: "Work", start: "2027-03-19", end: "2027-03-20", allDay: true, location: null, notes: null },
      ],
    };
  }
  await page.clock.install({ time: new Date("2027-03-18T15:10:00.000Z") });
  await page.route("**/snapshot.json", (route) => route.fulfill({ json: snapshot }));
  await page.route("**/api/**", (route) => {
    if (new URL(route.request().url()).pathname === "/api/state") {
      return route.fulfill({ json: {
        ok: true, serverTime: "2027-03-18T15:10:00.000Z", notes: [], manualItems: [], overrides: [],
        reminderChecks: [], createdReminders: [], remindersSnapshot: null, calendarSnapshot: control.calendar,
      } });
    }
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("https://api.open-meteo.com/**", (route) => {
    control.weatherRequests.push(route.request().url());
    if (control.weatherFails) return route.abort();
    return route.fulfill({
      json: {
        current: { temperature_2m: 62.2, weather_code: 61 },
        daily: { time: ["2027-03-18"], temperature_2m_max: [71], temperature_2m_min: [49], weather_code: [61] },
      },
    });
  });
  await page.goto("/#/today");
  await expect(page.locator(".weather-card").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  return control;
}

const visible = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

test("Weather shows live conditions, caches for 15 minutes, and falls back offline", async ({ page, context }) => {
  const control = await setup(page);
  const card = page.locator(".content .weather-card").first();
  await expect(card).toContainText("62° now");
  await expect(card).toContainText("High 71° · Low 49°");
  await expect(card).toContainText("Light rain");
  await expect(card).toContainText("Updated 8:10 AM");
  await expect(card.locator(".weather-icon")).toHaveText("🌦");
  expect(control.weatherRequests).toHaveLength(1);
  const url = new URL(control.weatherRequests[0]);
  expect(url.searchParams.get("latitude")).toBe("34.2367");
  expect(url.searchParams.get("longitude")).toBe("-116.0542");
  expect(url.searchParams.get("temperature_unit")).toBe("fahrenheit");

  await card.click();
  await expect(page.locator(".sheet")).toContainText("62° now");
  await expect(page.locator(".sheet")).toContainText("Updated 8:10 AM");
  await page.keyboard.press("Escape");

  await visible(page);
  await page.reload();
  await expect(card).toContainText("62° now");
  expect(control.weatherRequests).toHaveLength(1);

  await page.clock.fastForward(16 * 60 * 1000);
  await visible(page);
  await expect.poll(() => control.weatherRequests.length).toBe(2);

  await context.setOffline(true);
  await expect(card).toContainText("High 68° · Low 51°");
  await expect(card).toContainText("Mostly cloudy (from the 7 AM brief)");
  await expect(card).not.toContainText("62° now");

  await context.setOffline(false);
  await expect(card).toContainText("62° now");
});

test("Weather falls back to the morning brief when Open-Meteo fails", async ({ page }) => {
  await setup(page, { weatherFails: true });
  const card = page.locator(".content .weather-card").first();
  await expect(card).toContainText("High 68° · Low 51°");
  await expect(card).toContainText("Mostly cloudy (from the 7 AM brief)");
});

test("newer live calendar updates Today, At A Glance, and Schedule", async ({ page }) => {
  const control = await setup(page, { calendar: "newer" });
  await expect(page.locator(".glance-card")).toContainText("Today from 10 to 11 AM: “Sample live appointment”.");
  await expect(page.locator(".glance-card")).toContainText("Tomorrow has an all-day event: “Sample live holiday”.");
  await expect(page.locator(".glance-card")).not.toContainText("No calendar events today.");
  await expect(page.locator(".calendar-section")).toContainText("Sample live appointment");

  await page.locator(".glance-card").click();
  await expect(page.locator(".sheet")).toContainText("Sample clinic · Sample calendar note");
  await page.keyboard.press("Escape");

  await page.locator('.rail [data-action="tab"][data-tab="schedule"], .tabbar [data-action="tab"][data-tab="schedule"]').filter({ visible: true }).click();
  await expect(page.locator(".dayblock").nth(0)).toContainText("Sample live appointment");
  await expect(page.locator(".dayblock").nth(1)).toContainText("Sample live holiday");
  await expect(page.locator(".dayblock").nth(2).locator(".calendar-section")).toHaveCount(0);

  await page.setViewportSize({ width: 1104, height: 884 });
  await expect(page.locator(".pane.left")).toContainText("Sample live appointment");
  await page.locator('.rail [data-action="tab"][data-tab="today"]').click();
  await expect(page.locator(".pane.left .calendar-section")).toContainText("Sample live appointment");

  control.calendar = { ...control.calendar!, updatedAt: "2027-03-18T08:05:00-07:00", events: [] };
  await visible(page);
  await expect(page.locator(".pane.left .glance-card")).toContainText("No calendar events today.");
  await expect(page.locator(".pane.left")).not.toContainText("Sample live appointment");
});

for (const mode of ["older", "missing"] as const) {
  test("calendar uses the exported brief when live calendar is " + mode, async ({ page }) => {
    await setup(page, { calendar: mode });
    await expect(page.locator(".glance-card")).toContainText("No calendar events today.");
    await expect(page.locator(".calendar-section")).toHaveCount(0);
    await expect(page.getByText("Sample live appointment")).toHaveCount(0);
  });
}

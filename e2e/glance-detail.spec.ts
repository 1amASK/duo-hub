import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

test("opened Today At A Glance sheet shows more than the card", async ({ page }) => {
  const real = readFileSync("sample-snapshot.json", "utf8");
  await page.route("**/snapshot.json", (route) => route.fulfill({ status: 200, contentType: "application/json", body: real }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const card = page.locator(".glance-card").first();
  await card.waitFor();
  const cardText = ((await card.innerText()) ?? "").trim();
  expect(cardText).toContain("Sample Strength from 5:40 to 6:25 AM.");
  await card.click();
  const sheet = page.locator(".sheet").first();
  await expect(sheet).toBeVisible();
  const sheetText = ((await sheet.innerText()) ?? "").trim();
  expect(sheetText.length).toBeGreaterThan(cardText.length + 40);
  await expect(sheet.locator(".glance-section")).toHaveCount(6);
  await expect(sheet.getByRole("button", { name: /Open Workout/ })).toBeVisible();
  await expect(sheet.getByText("Segments")).toBeVisible();
  await expect(sheet.getByRole("button", { name: /Open Money/ }).first()).toBeVisible();
});

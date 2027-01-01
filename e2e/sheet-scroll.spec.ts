import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

async function open(page: Page, tab: string) {
  const snapshot = JSON.parse(readFileSync(new URL("../sample-snapshot.json", import.meta.url), "utf8"));
  const lines = snapshot.money.lines as Record<string, any>[];
  const tx = (snapshot.money.transactions as Record<string, any>[])[0];
  // Give the lowest budget category enough transactions to make its sheet scrollable.
  const last = lines[lines.length - 1];
  for (let i = 0; i < 20; i++) {
    snapshot.money.transactions.push({
      ...tx,
      id: "sample-sheet-" + i,
      date: snapshot.money.month + "-10",
      merchant: "Sample sheet merchant " + i,
      category: last.name,
      budgetCategoryId: last.id ?? last.name,
      budgetAllocations: undefined,
      amount: -1,
    });
  }
  await page.route("**/snapshot.json", (route) => route.fulfill({ json: snapshot }));
  await page.goto("/#/" + tab);
  await expect(page.locator("[data-scroll='main']")).toBeVisible();
  await page.waitForLoadState("networkidle");
}

async function scrollPage(page: Page): Promise<number> {
  return page.locator("[data-scroll='main']").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
}

async function pageTop(page: Page): Promise<number> {
  return page.locator("[data-scroll='main']").evaluate((el) => el.scrollTop);
}

async function openAndClose(trigger: Locator): Promise<void> {
  // Open without Playwright scrolling the background to bring the trigger into view.
  await trigger.evaluate((el: HTMLElement) => el.click());
}

async function assertOpenAtTop(page: Page, selector = ".sheet"): Promise<Locator> {
  const sheet = page.locator(selector);
  await expect(sheet).toBeVisible();
  expect(await sheet.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(sheet.locator(".sheet-top, .rem-form-top").first()).toBeInViewport({ ratio: 1 });
  expect(await sheet.evaluate((el) => getComputedStyle(el).overscrollBehaviorY)).toBe("contain");
  await expect(page.locator("html")).toHaveClass(/sheet-scroll-locked/);
  return sheet;
}

async function tryScrollingBackground(page: Page): Promise<boolean> {
  return page.locator("[data-scroll='main']").evaluate((el) => {
    const start = new Touch({ identifier: 1, target: el, clientX: 100, clientY: 300 });
    const end = new Touch({ identifier: 1, target: el, clientX: 100, clientY: 200 });
    el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, cancelable: true, touches: [start], changedTouches: [start] }));
    const move = new TouchEvent("touchmove", { bubbles: true, cancelable: true, touches: [end], changedTouches: [end] });
    el.dispatchEvent(move);
    return move.defaultPrevented;
  });
}

test("budget category sheet opens at the top and restores the Money page scroll", async ({ page }) => {
  await open(page, "money");
  const category = page.locator('[data-action="filter-budget-cat"]').last();
  await category.scrollIntoViewIfNeeded();
  await scrollPage(page);
  const before = await pageTop(page);
  expect(before).toBeGreaterThan(0);

  await category.click();
  const sheet = await assertOpenAtTop(page, ".budget-sheet");
  await expect(sheet.locator(".budget-sheet-total")).toBeInViewport({ ratio: 1 });
  await expect(sheet.locator("[data-budget-row]").first()).toBeInViewport();
  expect(Math.abs((await pageTop(page)) - before)).toBeLessThanOrEqual(2);
  expect(await tryScrollingBackground(page)).toBe(true);

  await page.mouse.move(10, 10);
  await sheet.evaluate((el) => { el.scrollTop = 300; });
  expect(await sheet.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(Math.abs((await pageTop(page)) - before)).toBeLessThanOrEqual(2);

  await sheet.locator('[data-action="close-sheet"]').evaluate((el: HTMLElement) => el.click());
  await expect(sheet).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveClass(/sheet-scroll-locked/);
  expect(Math.abs((await pageTop(page)) - before)).toBeLessThanOrEqual(2);

  // Reopening also starts at the top, and Escape restores the same page position.
  await category.click();
  await assertOpenAtTop(page, ".budget-sheet");
  await page.keyboard.press("Escape");
  await expect(page.locator(".budget-sheet")).toHaveCount(0);
  expect(Math.abs((await pageTop(page)) - before)).toBeLessThanOrEqual(2);
});

test("Today detail sheets open at the top and preserve the page position", async ({ page }) => {
  await open(page, "today");
  for (const card of ["glance", "weather", "budget", "reminders"]) {
    const trigger = page.locator('[data-action="today-sheet"][data-card="' + card + '"]').first();
    if ((await trigger.count()) === 0) continue;
    const before = await scrollPage(page);
    await openAndClose(trigger);
    const sheet = await assertOpenAtTop(page);
    await sheet.evaluate((el) => { el.scrollTop = 150; });
    await page.keyboard.press("Escape");
    await expect(page.locator(".sheet")).toHaveCount(0);
    expect(Math.abs((await pageTop(page)) - before)).toBeLessThanOrEqual(2);
  }
});

test("exercise and reminder sheets open at the top and preserve the page position", async ({ page }) => {
  await open(page, "workouts");
  const exercise = page.locator('[data-action="open-exercise"]').last();
  let before = await scrollPage(page);
  await openAndClose(exercise);
  const sheet = await assertOpenAtTop(page);
  await sheet.evaluate((el) => { el.scrollTop = 120; });

  // Moving to the next exercise opens that exercise at the top.
  const next = sheet.locator('[data-action="next-exercise"]');
  if (await next.count()) {
    await openAndClose(next);
    await assertOpenAtTop(page);
  }
  await page.keyboard.press("Escape");
  await expect(page.locator(".sheet")).toHaveCount(0);
  expect(Math.abs((await pageTop(page)) - before)).toBeLessThanOrEqual(2);

  await page.goto("/#/reminders");
  await page.locator('[data-action="tab"][data-tab="reminders"]').first().click();
  for (const action of ["created-open", "agenda-open-add"]) {
    const trigger = page.locator('[data-action="' + action + '"]').first();
    if ((await trigger.count()) === 0) continue;
    before = await scrollPage(page);
    await openAndClose(trigger);
    await assertOpenAtTop(page, ".rem-form");
    await page.keyboard.press("Escape");
    await expect(page.locator(".rem-form")).toHaveCount(0);
    expect(Math.abs((await pageTop(page)) - before)).toBeLessThanOrEqual(2);
  }
});

test("expanded schedule details keep their beginning visible", async ({ page }) => {
  await open(page, "schedule");
  const block = page.locator('[data-action="expand-block"]').last();
  await expect(block).toHaveCount(1);
  await scrollPage(page);
  await block.scrollIntoViewIfNeeded();
  await block.click();
  const expanded = page.locator('[data-action="expand-block"][aria-expanded="true"]');
  await expect(expanded).toHaveCount(1);
  await expect(expanded.locator(".n").first()).toBeInViewport();
  await expect(page.locator("html")).not.toHaveClass(/sheet-scroll-locked/);
});

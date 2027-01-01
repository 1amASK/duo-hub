import { expect, test, type CDPSession, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", hasTouch: true });

async function openApp(page: Page, tab = "today") {
  const snapshot = JSON.parse(readFileSync(new URL("../sample-snapshot.json", import.meta.url), "utf8"));
  const tx = (snapshot.money.transactions as Record<string, any>[])[0];
  for (let i = 0; i < 20; i++) {
    snapshot.money.transactions.push({ ...tx, id: "dismiss-" + i, today: true });
  }
  await page.route("**/api/notes/**", (route) => route.fulfill({ json: { ok: true, note: route.request().method() === "PUT" ? { revision: 1, updatedAt: new Date().toISOString() } : null } }));
  await page.goto("/#/" + tab);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("#app [data-scroll]").first()).toBeVisible();
}

async function drag(page: Page, start: { x: number; y: number }, distance: number, options: { hold?: boolean; fast?: boolean } = {}): Promise<CDPSession | null> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...start, id: 1 }] });
  const steps = options.fast ? 2 : 8;
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: start.x, y: start.y + distance * i / steps, id: 1 }],
    });
    if (!options.fast) await page.waitForTimeout(35);
  }
  if (options.hold) return cdp;
  if (!options.fast) await page.waitForTimeout(140);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
  return null;
}

async function release(cdp: CDPSession) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

async function point(locator: Locator, offsetY?: number) {
  const b = (await locator.boundingBox())!;
  return { x: b.x + b.width / 2, y: offsetY === undefined ? b.y + b.height / 2 : b.y + offsetY };
}

async function translate(sheet: Locator): Promise<number> {
  return sheet.evaluate((e) => {
    const t = getComputedStyle(e).transform;
    return t === "none" ? 0 : new DOMMatrixReadOnly(t).m42;
  });
}

async function bg(page: Page) {
  return page.locator("#app [data-scroll]").evaluateAll((els) => els.map((e) => e.scrollTop));
}

const cases = [
  { name: "Weather", tab: "today", trigger: '[data-action="today-sheet"][data-card="weather"]', sheet: '.sheet[aria-label="Weather"]', width: 390, height: 844 },
  { name: "Budget", tab: "today", trigger: '[data-action="today-sheet"][data-card="budget"]', sheet: '.sheet[aria-label="Budget"]', width: 390, height: 844 },
  { name: "At A Glance", tab: "today", trigger: '[data-action="today-sheet"][data-card="glance"]', sheet: '.sheet[aria-label="Today At A Glance"]', width: 390, height: 844 },
  { name: "Budget category folded", tab: "money", trigger: '[data-action="filter-budget-cat"]', sheet: ".budget-sheet", width: 390, height: 844 },
  { name: "Budget category unfolded", tab: "money", trigger: '[data-action="filter-budget-cat"]', sheet: ".budget-sheet", width: 1004, height: 714 },
  { name: "Agenda form", tab: "reminders", trigger: '[data-action="agenda-open-add"]', sheet: ".rem-form", width: 390, height: 844 },
];

for (const c of cases) {
  test.describe(c.name + " sheet dismissal", () => {
    test.use({ viewport: { width: c.width, height: c.height } });

    test("follows a drag, springs back, and closes by swipe, outside tap, Done, or handle", async ({ page }) => {
      await openApp(page, c.tab);
      const trigger = page.locator(c.trigger).last();
      const sheet = page.locator(c.sheet);
      await expect(trigger).toBeAttached();
      await trigger.scrollIntoViewIfNeeded();
      const before = await bg(page);
      const open = async () => {
        await trigger.evaluate((e: HTMLElement) => e.click());
        await expect(sheet).toBeVisible();
        expect(await sheet.evaluate((e) => e.scrollTop)).toBe(0);
      };
      const closed = async () => {
        await expect(sheet).toHaveCount(0);
        await expect(page.locator("body")).not.toHaveClass(/sheet-scroll-locked|attachment-scroll-locked/);
        expect(await bg(page)).toEqual(before);
      };

      await open();
      const handle = sheet.getByRole("button", { name: "Close", exact: true });
      await expect(handle).toBeVisible();
      await expect(handle).toHaveCSS("touch-action", "none");
      await expect(handle).toHaveCSS("user-select", "none");
      const layer = sheet.locator("xpath=..");
      const backdrop = layer.locator(":scope > .dim, :scope > .rem-dim");
      const height = (await sheet.boundingBox())!.height;

      const short = await drag(page, await point(handle), Math.min(60, height * 0.12), { hold: true });
      expect(await translate(sheet)).toBeGreaterThan(10);
      expect(Number(await backdrop.evaluate((e) => getComputedStyle(e).opacity))).toBeLessThan(1);
      await page.waitForTimeout(140);
      await release(short!);
      await expect.poll(() => translate(sheet)).toBe(0);
      await expect(sheet).toBeVisible();
      await expect(backdrop).toHaveCSS("opacity", "1");

      await drag(page, await point(handle), height * 0.4);
      await closed();

      // Dragging the header with a mouse also dismisses the sheet.
      await open();
      const header = sheet.locator(".sheet-top, .rem-form-top");
      const hp = await point(header);
      await page.mouse.move(hp.x, hp.y);
      await page.mouse.down();
      await page.mouse.move(hp.x, hp.y + height * 0.4, { steps: 6 });
      await page.mouse.up();
      await closed();

      await open();
      await page.touchscreen.tap(2, 2);
      await closed();

      await open();
      const form = c.sheet === ".rem-form";
      await sheet.getByRole("button", { name: form ? "Cancel" : "Done", exact: true }).tap();
      await closed();

      await open();
      await sheet.getByRole("button", { name: "Close", exact: true }).tap();
      await closed();
    });
  });
}

test("content drags dismiss only at the top, and a fast downward flick closes", async ({ page }) => {
  const snapshot = JSON.parse(readFileSync(new URL("../sample-snapshot.json", import.meta.url), "utf8"));
  const tx = (snapshot.money.transactions as Record<string, any>[])[0];
  for (let i = 0; i < 20; i++) {
    snapshot.money.transactions.push({ ...tx, id: "dismiss-scroll-" + i });
  }
  await page.route("**/snapshot.json", (route) => route.fulfill({ json: snapshot }));
  await openApp(page, "money");
  const category = tx.category ?? tx.line ?? tx.categoryId;
  const triggers = page.locator('[data-action="filter-budget-cat"]');
  let found = false;
  for (let i = 0; i < await triggers.count(); i++) {
    const id = await triggers.nth(i).getAttribute("data-category");
    if (id === category) {
      await triggers.nth(i).evaluate((e: HTMLElement) => e.click());
      found = true;
      break;
    }
  }
  if (!found) await triggers.last().evaluate((e: HTMLElement) => e.click());
  const sheet = page.locator(".budget-sheet");
  await expect(sheet).toBeVisible();
  // Make this sheet scrollable regardless of the sample data distribution.
  await sheet.evaluate((e) => {
    const spacer = document.createElement("div");
    spacer.className = "test-spacer";
    spacer.style.height = "1200px";
    spacer.textContent = "Scrollable content";
    e.appendChild(spacer);
    e.scrollTop = 80;
  });
  const before = await bg(page);
  const box = (await sheet.boundingBox())!;
  await drag(page, { x: box.x + 40, y: box.y + box.height * 0.6 }, 100);
  await expect(sheet).toBeVisible();
  expect(await translate(sheet)).toBe(0);

  await sheet.evaluate((e) => { e.scrollTop = 0; });
  const contentPoint = { x: box.x + 40, y: box.y + box.height * 0.65 };
  const held = await drag(page, contentPoint, 45, { hold: true });
  expect(await translate(sheet)).toBeGreaterThan(10);
  await page.waitForTimeout(140);
  await release(held!);
  await expect.poll(() => translate(sheet)).toBe(0);
  await expect(sheet).toBeVisible();

  // Upward movement from the top scrolls the content instead of dismissing.
  await drag(page, { x: box.x + 40, y: box.y + box.height * 0.7 }, -180);
  await expect(sheet).toBeVisible();
  await expect.poll(() => sheet.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);

  await sheet.evaluate((e) => { e.scrollTop = 0; });
  await drag(page, { x: box.x + 40, y: box.y + box.height * 0.55 }, box.height * 0.4);
  await expect(sheet).toHaveCount(0);
  expect(await bg(page)).toEqual(before);

  await page.locator('[data-action="tab"][data-tab="today"]').first().click();
  await page.locator('[data-action="today-sheet"][data-card="weather"]').first().evaluate((e: HTMLElement) => e.click());
  const weather = page.locator('.sheet[aria-label="Weather"]');
  await expect(weather).toBeVisible();
  const h = (await weather.boundingBox())!.height;
  await drag(page, await point(weather.locator(".grab")), Math.min(80, h * 0.22), { fast: true });
  await expect(weather).toHaveCount(0);
});

for (const layout of [
  { name: "folded", width: 390, height: 844 },
  { name: "unfolded", width: 1004, height: 714 },
]) {
  test("attachment file sheets spring back and dismiss: " + layout.name, async ({ page }) => {
    await page.setViewportSize({ width: layout.width, height: layout.height });
    await openApp(page, "reminders");
    await page.locator("#work-note-file-input").setInputFiles({
      name: "checklist.txt", mimeType: "text/plain", buffer: Buffer.from("Check gear"),
    });
    const trigger = page.getByRole("button", { name: "Open File checklist.txt" });
    await expect(trigger).toBeVisible();
    await trigger.scrollIntoViewIfNeeded();
    await trigger.tap();
    const sheet = page.getByRole("dialog", { name: "File Viewer" });
    await expect(sheet).toBeVisible();
    const handle = sheet.getByRole("button", { name: "Close", exact: true });
    const height = (await sheet.boundingBox())!.height;

    const short = await drag(page, await point(handle), 35, { hold: true });
    expect(await translate(sheet)).toBeGreaterThan(10);
    const alpha = await page.locator(".attachment-overlay").evaluate((e) => {
      const m = getComputedStyle(e).backgroundColor.match(/[\d.]+/g)!.map(Number);
      return m[3] ?? 1;
    });
    expect(alpha).toBeLessThan(0.66);
    await page.waitForTimeout(140);
    await release(short!);
    await expect.poll(() => translate(sheet)).toBe(0);
    await expect(sheet).toBeVisible();

    await drag(page, await point(sheet.locator(".attachment-generic-name")), height * 0.45);
    await expect(sheet).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveClass(/attachment-scroll-locked/);

    await trigger.tap();
    await page.touchscreen.tap(2, 2);
    await expect(sheet).toHaveCount(0);

    await trigger.tap();
    await sheet.getByRole("button", { name: "Close File Viewer" }).tap();
    await expect(sheet).toHaveCount(0);

    await trigger.tap();
    await sheet.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(sheet).toHaveCount(0);
  });
}

import { expect, test, type Page } from "@playwright/test";

async function sheetColors(page: Page, selector: string) {
  return page.locator(selector).first().evaluate((el) => {
    const parse = (c: string) => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const p = m[1].split(",").map((x) => Number(x.trim()));
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    };
    const lum = (c: { r: number; g: number; b: number }) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const cs = getComputedStyle(el);
    const bg = parse(cs.backgroundColor) ?? { r: 255, g: 255, b: 255, a: 1 };
    const texts: { text: string; ratio: number }[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n = walker.nextNode();
    while (n) {
      const text = (n.textContent ?? "").trim();
      const parent = n.parentElement;
      if (text && parent && parent.getClientRects().length > 0) {
        const fg = parse(getComputedStyle(parent).color);
        if (fg) {
          const l1 = lum(fg);
          const l2 = lum(bg);
          const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          texts.push({ text: text.slice(0, 40), ratio });
        }
      }
      n = walker.nextNode();
    }
    return { bgLum: lum(bg), bg: cs.backgroundColor, texts };
  });
}

test.describe("dark mode sheets", () => {
  test.use({ colorScheme: "dark", viewport: { width: 390, height: 844 } });

  test("sheets are dark with readable text in dark mode, including Increase Contrast", async ({ page }) => {
    await page.goto("/");
    await page.locator('[data-action="today-sheet"]').first().waitFor();
    const glance = page.locator('[data-action="today-sheet"][data-card="glance"]').first();
    await glance.click();
    await expect(page.locator(".sheet")).toBeVisible();
    let c = await sheetColors(page, ".sheet");
    expect(c.bgLum, "glance sheet bg " + c.bg).toBeLessThan(0.2);
    for (const t of c.texts) expect(t.ratio, "glance: " + t.text).toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press("Escape");

    await page.locator('[data-action="tab"][data-tab="workouts"]').first().click();
    await page.locator('[data-action="open-exercise"]').first().locator(".n").click();
    await expect(page.locator(".sheet")).toBeVisible();
    c = await sheetColors(page, ".sheet");
    expect(c.bgLum, "exercise sheet bg " + c.bg).toBeLessThan(0.2);
    for (const t of c.texts) expect(t.ratio, "exercise: " + t.text).toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press("Escape");

    await page.locator('[data-action="tab"][data-tab="reminders"]').first().click();
    const add = page.locator('[data-action="agenda-open-add"]').first();
    if (await add.count()) {
      await add.click();
      if (await page.locator(".rem-form").count()) {
        c = await sheetColors(page, ".rem-form");
        expect(c.bgLum, "agenda form bg " + c.bg).toBeLessThan(0.2);
        for (const t of c.texts) expect(t.ratio, "agenda form: " + t.text).toBeGreaterThanOrEqual(4.5);
        await page.keyboard.press("Escape");
      }
    }

    await page.evaluate(() => document.documentElement.setAttribute("data-contrast", "high"));
    await page.locator('[data-action="tab"][data-tab="today"]').first().click();
    await page.locator('[data-action="today-sheet"]').first().click();
    c = await sheetColors(page, ".sheet");
    expect(c.bgLum, "high contrast sheet bg " + c.bg).toBeLessThan(0.2);
    for (const t of c.texts) expect(t.ratio, "high contrast: " + t.text).toBeGreaterThanOrEqual(4.5);
  });
});

test("budget category rows open matching transactions", async ({ page }) => {
  await page.goto("/");
  await page.locator('[data-action="tab"][data-tab="money"]').first().click();
  const rows = page.locator('[data-action="filter-budget-cat"]');
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    await page.locator('[data-action="tab"][data-tab="money"]').first().click();
    const overview = page.locator('[data-action="money-view"][data-view="overview"]');
    if (await overview.count()) await overview.first().click();
    const row = page.locator('[data-action="filter-budget-cat"]').nth(i);
    const name = (await row.locator(".nm").textContent()) ?? "";
    await row.click();
    const summary = page.locator(".budget-sheet-total");
    await expect(summary, name).toBeVisible();
    const shown = await page.locator("[data-budget-row]").count();
    const spentText = (await summary.textContent()) ?? "";
    if (!/of \$0(?:\.00)? spent/.test(spentText)) {
      expect(shown, name + " " + spentText).toBeGreaterThan(0);
      expect(await page.getByText("No matching transactions.").count(), name).toBe(0);
    }
    await page.locator('.budget-sheet [data-action="close-sheet"]').last().click();
  }
});

test("timed workout segments have a Start timer with pause and reset", async ({ page }) => {
  await page.goto("/");
  await page.locator('[data-action="tab"][data-tab="workouts"]').first().click();
  const start = page.locator('[data-action="segment-start"]').first();
  if ((await start.count()) === 0) test.skip();
  await expect(start).toBeVisible();
  const box = await start.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expect(start).toContainText(/Start \d+:\d\d/);
  await start.click();
  const timer = page.locator("[data-segment-timer]");
  await expect(timer).toBeVisible();
  await expect(timer.locator(".seg-ring")).toBeVisible();
  await timer.locator('[data-action="segment-pause"]').click();
  await expect(timer).toContainText("Paused");
  await timer.locator('[data-action="segment-reset"]').click();
  await expect(timer).toContainText("Paused");
  await timer.locator('[data-action="segment-close"]').click();
  await expect(timer).toHaveCount(0);
});

test("work notes default to bullets and support indent", async ({ page }) => {
  await page.goto("/");
  await page.locator('[data-action="tab"][data-tab="reminders"]').first().click();
  const editor = page.locator("#work-note-textarea");
  await editor.scrollIntoViewIfNeeded();
  await expect(editor.locator(".note-line.bullet")).toHaveCount(1);
  await editor.click();
  await page.keyboard.type("Brief");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Nested item");
  await page.locator('[data-action="note-indent"]').click();
  await expect(editor.locator('.note-line.bullet[data-level="1"]')).toHaveCount(1);
  await page.locator('[data-action="note-indent"]').click();
  await expect(editor.locator('.note-line.bullet[data-level="2"]')).toHaveCount(1);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(editor.locator('.note-line.bullet[data-level="1"]')).toHaveCount(1);
  for (const sel of ["note-indent", "note-outdent", "note-toggle-bullet"]) {
    const b = await page.locator('[data-action="' + sel + '"]').boundingBox();
    expect(b?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
});

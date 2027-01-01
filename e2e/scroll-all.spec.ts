import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const layouts = [
  { name: "folded", width: 390, height: 844, wide: false },
  { name: "unfolded portrait", width: 884, height: 1104, wide: false },
  { name: "unfolded landscape", width: 1104, height: 884, wide: true },
] as const;
type Layout = (typeof layouts)[number];
const tabs = ["today", "workouts", "schedule", "reminders", "money", "settings"] as const;

async function setup(page: Page, layout: Layout, tab: string): Promise<void> {
  await page.setViewportSize({ width: layout.width, height: layout.height });
  const snapshot = JSON.parse(readFileSync(new URL("../sample-snapshot.json", import.meta.url), "utf8"));
  snapshot.today.reminders.push({ title: "Sample alert", detail: "Sample alert detail", kind: "alert" });
  snapshot.today.glance = "Sample morning briefing.";
  snapshot.today.glanceItems = [{
    id: "sample-glance", short: "No calendar events today.", kind: "calendar",
    detail: { events: [{ title: "No calendar events today", when: "Today" }] },
    link: { label: "Open Schedule", tab: "schedule" },
  }];
  await page.clock.install({ time: new Date("2027-03-18T15:10:00.000Z") });
  await page.route("**/snapshot.json", (route) => route.fulfill({ json: snapshot }));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/state") {
      return route.fulfill({ json: {
        ok: true, serverTime: "2027-03-18T15:10:00.000Z", notes: [], manualItems: [], overrides: [],
        reminderChecks: [], createdReminders: [], remindersSnapshot: null, calendarSnapshot: null,
      } });
    }
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("https://api.open-meteo.com/**", (route) => route.abort());
  // Extra space makes every pane scrollable, including ones whose sample content is short.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = ".content::after,.pane::after,.sheet::after,.rem-form::after{content:'';display:block;height:1400px;flex:none}" +
        "*{scroll-behavior:auto!important;animation:none!important;transition:none!important}";
      document.head.appendChild(style);
    });
  });
  await page.goto("/#/" + tab);
  await expect(page.locator("[data-scroll-tab='" + tab + "']").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
}

function pane(page: Page, layout: Layout, side: "list" | "detail" = "list"): Locator {
  return page.locator("[data-scroll='" + (layout.wide ? (side === "list" ? "left" : "right") : "main") + "']");
}

async function top(locator: Locator): Promise<number> {
  return locator.evaluate((el) => el.scrollTop);
}

async function scroll(locator: Locator, value: number): Promise<number> {
  await locator.evaluate(async (el, v) => {
    el.scrollTop = v;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  }, value);
  const actual = await top(locator);
  expect(actual).toBe(value);
  return actual;
}

async function tap(locator: Locator): Promise<void> {
  await expect(locator).not.toHaveCount(0);
  await locator.first().evaluate((el: HTMLElement) => el.click());
}

async function expectTop(locator: Locator, expected: number): Promise<void> {
  await expect(locator).toBeVisible();
  await expect.poll(() => top(locator)).toBe(expected);
  await locator.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  expect(await top(locator)).toBe(expected);
}

async function go(page: Page, layout: Layout, tab: string): Promise<void> {
  const nav = layout.wide ? ".rail" : ".tabbar";
  let button = page.locator(nav + ' [data-action="tab"][data-tab="' + tab + '"]').filter({ visible: true });
  if ((await button.count()) === 0) button = page.locator('nav [data-action="tab"][data-tab="' + tab + '"]').filter({ visible: true });
  await expect(button.first()).toBeVisible();
  await button.first().click();
  await expect(page.locator("[data-scroll-tab='" + tab + "']").first()).toBeVisible();
}

async function swipe(page: Page, direction: "next" | "previous"): Promise<void> {
  await page.locator("[data-scroll='main']").evaluate((el, dir) => {
    const box = el.getBoundingClientRect();
    const from = dir === "next" ? box.right - 30 : box.left + 30;
    const to = dir === "next" ? box.left + 30 : box.right - 30;
    const y = box.top + 20;
    for (const [type, x] of [["pointerdown", from], ["pointermove", to], ["pointerup", to]] as const) {
      el.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 9, pointerType: "touch",
        button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y,
      }));
    }
  }, direction);
}

async function scrub(page: Page, from: string, to: string): Promise<void> {
  await page.evaluate(({ from, to }) => {
    const nav = [...document.querySelectorAll<HTMLElement>(".rail, .tabbar")]
      .find((node) => getComputedStyle(node).display !== "none")!;
    const center = (tab: string) => {
      const b = nav.querySelector<HTMLElement>('[data-action="tab"][data-tab="' + tab + '"]')!.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    };
    const a = center(from), b = center(to);
    const mid = from === to ? { x: a.x + 8, y: a.y + 8 } : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    for (const [type, point] of [["pointerdown", a], ["pointermove", mid], ["pointerup", b]] as const) {
      nav.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, pointerId: 7, pointerType: "touch",
        button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: point.x, clientY: point.y,
      }));
    }
  }, { from, to });
  await expect(page.locator("[data-scroll-tab='" + to + "']").first()).toBeVisible();
  await expect.poll(() => top(page.locator("[data-scroll]").first())).toBe(0);
}

const action = (name: string, attr?: string, value?: string) =>
  '[data-action="' + name + '"]' + (attr ? "[" + attr + '="' + value + '"]' : "");

interface SheetCase {
  name: string;
  tab: string;
  trigger: string;
  last?: boolean;
  form?: boolean;
  everyLayout?: boolean;
}

const sheets: SheetCase[] = [
  { name: "Weather", tab: "today", trigger: action("today-sheet", "data-card", "weather") },
  { name: "Money preview", tab: "today", trigger: action("today-sheet", "data-card", "budget") },
  { name: "At A Glance", tab: "today", trigger: action("today-sheet", "data-card", "glance") },
  { name: "Reminders preview", tab: "today", trigger: action("today-sheet", "data-card", "reminders") },
  { name: "first exercise", tab: "workouts", trigger: action("open-exercise") },
  { name: "last exercise", tab: "workouts", trigger: action("open-exercise"), last: true },
  { name: "first budget category", tab: "money", trigger: action("filter-budget-cat"), everyLayout: true },
  { name: "last budget category", tab: "money", trigger: action("filter-budget-cat"), last: true, everyLayout: true },
  { name: "Add Reminder", tab: "reminders", trigger: action("created-open"), form: true, everyLayout: true },
  { name: "Add Agenda Item", tab: "reminders", trigger: action("agenda-open-add"), form: true, everyLayout: true },
  { name: "Edit Agenda Item", tab: "reminders", trigger: action("agenda-edit"), form: true, everyLayout: true },
];

for (const layout of layouts) {
  test.describe(layout.name, () => {
    test.use({ serviceWorkers: "block" });

    test("tapping every tab in the switcher opens its main page at the top", async ({ page }) => {
      await setup(page, layout, "today");
      for (const [index, tab] of tabs.entries()) {
        if (index > 0) {
          await scroll(pane(page, layout), 100 + index * 70);
          if (layout.wide) await scroll(pane(page, layout, "detail"), 130 + index * 60);
          await go(page, layout, tab);
        }
        await expectTop(pane(page, layout), 0);
        if (layout.wide) await expectTop(pane(page, layout, "detail"), 0);

        await scroll(pane(page, layout), 450);
        if (layout.wide) await scroll(pane(page, layout, "detail"), 350);
        await go(page, layout, tab);
        await expectTop(pane(page, layout), 0);
        if (layout.wide) await expectTop(pane(page, layout, "detail"), 0);
      }

      // A tab previously left in a sub-view returns to its main page.
      await go(page, layout, "money");
      await tap(page.locator(action("money-view", "data-view", "transactions")));
      await tap(page.locator(action("tx-filter-cat")));
      await scroll(pane(page, layout, layout.wide ? "detail" : "list"), 220);
      await go(page, layout, "today");
      await go(page, layout, "money");
      await expect(page.locator(action("money-view", "data-view", "overview"))).toHaveClass(/on/);
      await expectTop(pane(page, layout), 0);
      if (layout.wide) await expectTop(pane(page, layout, "detail"), 0);

      await go(page, layout, "settings");
      await tap(page.locator(action("settings-cat", "data-cat", "text")));
      await scroll(pane(page, layout, layout.wide ? "detail" : "list"), 220);
      await go(page, layout, "settings");
      await expect(page.locator(action("settings-back"))).toHaveCount(0);
      if (layout.wide) {
        await expect(pane(page, layout, "detail")).toHaveAttribute("data-scroll-detail", "appearance");
        await expectTop(pane(page, layout, "detail"), 0);
      }
      await expectTop(pane(page, layout), 0);
    });

    test("re-tapping Reminders closes its detail and keeps autosaved notes", async ({ page }) => {
      await setup(page, layout, "reminders");
      const note = page.locator("#work-note-textarea");
      await note.fill("Sample note that must remain saved");
      await page.locator(action("note-date-pick")).evaluate((el: HTMLInputElement) => {
        el.value = "2027-03-17";
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await note.fill("Sample previous day note");
      await scroll(pane(page, layout), 300);
      await go(page, layout, "reminders");
      await expectTop(pane(page, layout), 0);
      await expect(note).toHaveAttribute("data-day", "2027-03-18");
      await expect(note).toContainText("Sample note that must remain saved");

      await tap(page.locator(action("created-open")));
      await expect(page.locator(".rem-form")).toBeVisible();
      await tap(page.locator((layout.wide ? ".rail" : "nav") + ' [data-action="tab"][data-tab="workouts"]'));
      await expect(page.locator(".rem-form")).toHaveCount(0);
      await expect(page.locator("html")).not.toHaveClass(/sheet-scroll-locked/);
      await expectTop(pane(page, layout), 0);

      await go(page, layout, "reminders");
      await expect(note).toContainText("Sample note that must remain saved");
      await page.locator(action("note-date-pick")).evaluate((el: HTMLInputElement) => {
        el.value = "2027-03-17";
        el.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await expect(note).toContainText("Sample previous day note");
    });

    test("drag-scrubbing along the switcher resets the destination tab", async ({ page }) => {
      await setup(page, layout, "today");
      await tap(page.locator(action("tab", "data-tab", "workouts")));
      await tap(pane(page, layout).locator(action("open-exercise")).last());
      if (!layout.wide) await page.keyboard.press("Escape");
      await scroll(pane(page, layout), 300);
      await scrub(page, "workouts", "today");
      await scroll(pane(page, layout), 200);
      await scrub(page, "today", "workouts");
      await expectTop(pane(page, layout), 0);
      if (layout.wide) {
        const first = await pane(page, layout).locator(action("open-exercise")).first().getAttribute("data-exercise");
        await expect(pane(page, layout, "detail")).toHaveAttribute("data-scroll-detail", first!);
        await expectTop(pane(page, layout, "detail"), 0);
      }
      await scroll(pane(page, layout), 260);
      await scrub(page, "today", "workouts");
      // Scrubbing from another position back to the current tab also resets it.
      await scrub(page, "workouts", "workouts");
      await expectTop(pane(page, layout), 0);
    });

    test("tab taps scroll smoothly and honor reduced motion", async ({ page }) => {
      await setup(page, layout, "today");
      await page.evaluate(() => {
        const calls: ScrollToOptions[] = [];
        (window as unknown as { scrollCalls: ScrollToOptions[] }).scrollCalls = calls;
        const original = Element.prototype.scrollTo;
        Element.prototype.scrollTo = function (this: Element, ...args: any[]) {
          if (typeof args[0] === "object" && args[0]) calls.push(args[0]);
          return (original as any).apply(this, args);
        } as typeof Element.prototype.scrollTo;
      });
      await scroll(pane(page, layout), 300);
      await go(page, layout, "today");
      await expectTop(pane(page, layout), 0);
      expect(await page.evaluate(() => (window as unknown as { scrollCalls: ScrollToOptions[] }).scrollCalls))
        .toContainEqual({ top: 0, behavior: "smooth" });

      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.evaluate(() => {
        (window as unknown as { scrollCalls: ScrollToOptions[] }).scrollCalls.length = 0;
      });
      await scroll(pane(page, layout), 300);
      await tap(page.locator("nav " + action("tab", "data-tab", "today")).filter({ visible: true }));
      expect(await top(pane(page, layout))).toBe(0);
      expect(await page.evaluate(() => (window as unknown as { scrollCalls: ScrollToOptions[] }).scrollCalls)).toEqual([]);
    });

    if (!layout.wide) {
      test("horizontal page swipes keep each tab's own scroll position", async ({ page }) => {
        await setup(page, layout, "today");
        await scroll(pane(page, layout), 180);
        await swipe(page, "next");
        await expect(page.locator("[data-scroll-tab='workouts']")).toBeVisible();
        await expectTop(pane(page, layout), 0);
        await scroll(pane(page, layout), 320);
        await swipe(page, "next");
        await expect(page.locator("[data-scroll-tab='schedule']")).toBeVisible();
        await expectTop(pane(page, layout), 0);
        await scroll(pane(page, layout), 240);
        await swipe(page, "previous");
        await expect(page.locator("[data-scroll-tab='workouts']")).toBeVisible();
        await expectTop(pane(page, layout), 320);
        await swipe(page, "previous");
        await expect(page.locator("[data-scroll-tab='today']")).toBeVisible();
        await expectTop(pane(page, layout), 180);
      });
    }

    for (const item of sheets) {
      if (layout.wide && !item.everyLayout) continue;
      test(item.name + " sheet opens at the top and restores its parent", async ({ page }) => {
        await setup(page, layout, item.tab);
        const list = pane(page, layout);
        let trigger = list.locator(item.trigger);
        if (item.last) trigger = trigger.last();
        else trigger = trigger.first();
        await expect(trigger).toHaveCount(1);
        const before = await scroll(list, 280);
        const detailBefore = layout.wide ? await scroll(pane(page, layout, "detail"), 190) : 0;
        const sheet = page.locator(item.form ? ".rem-form" : ".sheet");

        for (const close of ["button", "escape"]) {
          await tap(trigger);
          await expectTop(sheet, 0);
          await expect(sheet.locator(".sheet-top, .rem-form-top").first()).toBeInViewport({ ratio: 1 });
          await expect(page.locator("html")).toHaveClass(/sheet-scroll-locked/);
          expect(await sheet.evaluate((el) => getComputedStyle(el).overscrollBehaviorY)).toBe("contain");

          const blocked = await list.evaluate((el) => el.dispatchEvent(new WheelEvent("wheel", {
            bubbles: true, cancelable: true, deltaY: 120,
          })) === false);
          expect(blocked).toBe(true);
          await list.evaluate((el) => { el.scrollTop = el.scrollTop + 90; });
          await expectTop(list, before);
          await scroll(sheet, 220);
          await expectTop(list, before);

          if (!item.form && item.tab === "workouts") {
            const next = sheet.locator(action("next-exercise"));
            if (await next.count()) {
              await tap(next);
              await expectTop(sheet, 0);
              await scroll(sheet, 160);
            }
          }

          if (close === "escape") await page.keyboard.press("Escape");
          else await tap(sheet.locator('[data-action="close-sheet"], [data-action="created-close"], [data-action="agenda-close-form"]'));
          await expect(sheet).toHaveCount(0);
          await expect(page.locator("html")).not.toHaveClass(/sheet-scroll-locked/);
          await expectTop(list, before);
          if (layout.wide) await expectTop(pane(page, layout, "detail"), detailBefore);
        }
      });
    }

    test("Edit Reminder sheet opens at the top and restores Reminders", async ({ page }) => {
      await setup(page, layout, "reminders");
      await tap(page.locator(action("created-open")));
      await page.locator('.rem-form input[name="title"]').fill("Sample created scroll reminder");
      await page.locator(".rem-form").getByRole("button", { name: /Save|Add Reminder|Create/ }).evaluate((el: HTMLElement) => el.click());
      await expect(page.locator(".rem-form")).toHaveCount(0);
      const created = page.locator(action("rem-select")).filter({ hasText: "Sample created scroll reminder" });
      if ((await page.locator(action("created-edit")).count()) === 0 && (await created.count())) await tap(created);
      const before = await scroll(pane(page, layout), 240);
      await tap(page.locator(action("created-edit")));
      await expectTop(page.locator(".rem-form"), 0);
      await expect(page.locator(".rem-form")).toHaveAttribute("aria-label", "Edit Reminder");
      await scroll(page.locator(".rem-form"), 150);
      await tap(page.locator(".rem-form").locator(action("created-close")));
      await expectTop(pane(page, layout), before);
    });

    test("link from a sheet opens another tab at the top", async ({ page }) => {
      await setup(page, layout, "today");
      await scroll(pane(page, layout), 260);
      if (layout.wide) await tap(page.locator(action("today-card", "data-card", "glance")));
      else await tap(page.locator(action("today-sheet", "data-card", "glance")));
      await tap(page.locator(".glance-link"));
      await expect(page.locator("[data-scroll-tab='schedule']").first()).toBeVisible();
      await expect(page.locator(".sheet")).toHaveCount(0);
      await expectTop(pane(page, layout), 0);
      if (layout.wide) await expectTop(pane(page, layout, "detail"), 0);
      await go(page, layout, "today");
      await expectTop(pane(page, layout), 0);
    });

    const details: { tab: string; triggers: string[] }[] = [
      { tab: "today", triggers: ["glance", "budget", "reminders", "coursera", "alerts", "weather"].map((c) => action("today-card", "data-card", c)) },
      { tab: "workouts", triggers: [action("open-exercise")] },
      { tab: "schedule", triggers: [action("select-block")] },
      { tab: "reminders", triggers: [action("rem-select", "data-id", "sample-rem-1"), action("rem-select", "data-id", "sample-rem-2"), action("rem-select", "data-id", "sample-rem-3")] },
      { tab: "money", triggers: ["transactions", "upcoming", "accounts", "overview"].map((v) => action("money-view", "data-view", v)) },
      { tab: "settings", triggers: ["haptics", "text", "tab", "freshness", "grok", "signout", "appearance"].map((c) => action("settings-cat", "data-cat", c)) },
    ];

    for (const detail of details) {
      if (!layout.wide) continue;
      test(detail.tab + " right detail pane resets when another item is selected", async ({ page }) => {
        await setup(page, layout, detail.tab);
        const left = pane(page, layout);
        const right = pane(page, layout, "detail");
        const triggers: Locator[] = detail.tab === "workouts"
          ? [left.locator(detail.triggers[0]).nth(1), left.locator(detail.triggers[0]).last(), left.locator(detail.triggers[0]).first()]
          : detail.tab === "schedule"
            ? [left.locator(detail.triggers[0]).first(), left.locator(detail.triggers[0]).nth(1), left.locator(detail.triggers[0]).last()]
            : detail.triggers.map((selector) => page.locator(selector).first());
        for (const trigger of triggers) {
          await scroll(left, 180);
          await scroll(right, 270);
          const previous = await right.getAttribute("data-scroll-detail");
          await tap(trigger);
          const current = await right.getAttribute("data-scroll-detail");
          if (current === previous) {
            await expectTop(right, 270);
          } else {
            await expectTop(right, 0);
            await scroll(right, 250);
            // Selecting the same item again must keep the current position.
            await tap(trigger);
            if (detail.tab === "reminders") {
              // Tapping the selected reminder again returns to the work notes.
              await expectTop(right, 0);
            } else {
              await expectTop(right, 250);
            }
          }
          await expectTop(left, 180);
        }
        if (detail.tab === "workouts") {
          await scroll(right, 230);
          const next = right.locator(action("next-exercise"));
          if (await next.count()) {
            await tap(next);
            await expectTop(right, 0);
          }
        }
        if (detail.tab === "schedule") {
          await scroll(left, 180);
          await scroll(right, 230);
          await tap(left.locator(action("select-day")).nth(1));
          await expectTop(left, 0);
          await expectTop(right, 0);
        }
        if (detail.tab === "money") {
          await tap(page.locator(action("money-view", "data-view", "transactions")));
          await scroll(right, 230);
          await tap(right.locator(action("tx-filter-cat")));
          await expectTop(right, 0);
        }
        if (detail.tab === "reminders") {
          if (await right.locator(action("rem-clear-select")).count()) {
            await scroll(right, 230);
            await tap(right.locator(action("rem-clear-select")));
            await expectTop(right, 0);
          }
          await scroll(right, 230);
          const picker = page.locator(action("note-date-pick"));
          await picker.evaluate((el: HTMLInputElement) => {
            el.value = "2027-03-17";
            el.dispatchEvent(new Event("change", { bubbles: true }));
          });
          await expectTop(right, 0);
        }
      });
    }

    if (!layout.wide) {
      for (const category of ["appearance", "haptics", "text", "tab", "freshness", "grok", "signout"]) {
        test("Settings " + category + " detail opens at the top and Back restores the list", async ({ page }) => {
          await setup(page, layout, "settings");
          const main = pane(page, layout);
          await scroll(main, 200);
          await tap(main.locator(action("settings-cat", "data-cat", category)));
          await expect(main.locator(action("settings-back"))).toBeVisible();
          await expectTop(main, 0);
          await scroll(main, 180);
          await tap(main.locator(action("settings-back")));
          await expectTop(main, 200);
        });
      }

      test("every Money view starts at the top", async ({ page }) => {
        await setup(page, layout, "money");
        const main = pane(page, layout);
        for (const view of ["transactions", "upcoming", "accounts", "overview"]) {
          await scroll(main, 200);
          await tap(main.locator(action("money-view", "data-view", view)));
          await expectTop(main, 0);
        }
        await tap(main.locator(action("money-view", "data-view", "transactions")));
        await scroll(main, 200);
        await tap(main.locator(action("tx-filter-cat")));
        await expectTop(main, 0);
      });

      test("Schedule inline details preserve the page position", async ({ page }) => {
        await setup(page, layout, "schedule");
        const main = pane(page, layout);
        await scroll(main, 200);
        await tap(main.locator(action("expand-block")).nth(2));
        const expanded = main.locator('[data-action="expand-block"][aria-expanded="true"]');
        await expect(expanded).toHaveCount(1);
        expect(await expanded.evaluate((el) => {
          const parent = el.closest("[data-scroll]")!.getBoundingClientRect();
          const rect = el.getBoundingClientRect();
          return rect.top >= parent.top - 2 && rect.top < parent.bottom;
        })).toBe(true);
        await expect(page.locator("html")).not.toHaveClass(/sheet-scroll-locked/);
      });
    }

    test("Reminders collapsible panels do not jump to another position", async ({ page }) => {
      await setup(page, layout, "reminders");
      const list = pane(page, layout);
      await scroll(list, 150);
      const section = list.locator(action("rem-section-toggle", "data-section", "previous"));
      await tap(section);
      await tap(section);
      await expectTop(list, 150);

      const selected = action("rem-select", "data-id", "sample-rem-2");
      if (!layout.wide) {
        await tap(list.locator(selected));
        await expect(list.locator('.rem-row.selected [data-action="rem-select"][data-id="sample-rem-2"]')).toHaveCount(1);
        await expectTop(list, 150);
        await tap(list.locator(selected));
        await expectTop(list, 150);
      }
      for (const name of ["rem-toggle-shopping", "rem-toggle-upcoming"]) {
        const toggle = list.locator(action(name));
        if (await toggle.count()) {
          await tap(toggle);
          await expectTop(list, 150);
          await tap(toggle);
          await expectTop(list, 150);
        }
      }
    });
  });
}

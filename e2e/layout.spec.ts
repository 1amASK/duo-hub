import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const sampleSnapshot = JSON.parse(readFileSync(resolve("sample-snapshot.json"), "utf8")) as {
  money: { spent: number; target: number; cap: number; paceStatus: string };
  today: { weather?: { hourly?: unknown } };
};

const VIEWPORTS = [
  { name: "narrow", width: 382, height: 678 },
  { name: "outer", width: 466, height: 678 },
  { name: "inner-landscape", width: 951, height: 669 },
  { name: "inner-portrait", width: 669, height: 951 },
] as const;

const TABS = ["#/today", "#/workouts", "#/schedule", "#/money", "#/settings"] as const;
const MORNING = new Date("2027-03-18T13:10:00.000Z");

async function openHub(page: Page, hash: string): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem("duo-hub-theme", "light");
    localStorage.setItem(
      "duo-hub-settings",
      JSON.stringify({ theme: "light", haptics: false, textSize: "default", defaultTab: "automatic" }),
    );
  });
  await page.clock.install({ time: MORNING });
  await page.goto(`/${hash}`);
  await expect(page.locator("h1").first()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.evaluate(async () => { await document.fonts.ready; });
}

async function assertNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const nodes = [document.documentElement, document.body, ...document.querySelectorAll<HTMLElement>(".content, .pane, .app, .shell")];
    return nodes.map((node) => ({
      name: node.className || node.tagName,
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
    }));
  });
  for (const node of overflow) {
    expect(node.scrollWidth, `${node.name} scrollWidth`).toBeLessThanOrEqual(node.clientWidth + 1);
  }
}

async function assertContentReachesRail(page: Page, viewportWidth: number): Promise<void> {
  const right = await page.evaluate(() => {
    const nodes = [...document.querySelectorAll<HTMLElement>(".card, .group, .nextup, .hero, .budget-card, .preview-pair, .pane.right, .seg")];
    const visible = nodes
      .map((node) => node.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight);
    return visible.reduce((max, box) => Math.max(max, box.right), 0);
  });
  expect(right).toBeGreaterThan(0);
  expect(viewportWidth - right).toBeLessThanOrEqual(100);
}

async function assertNavDoesNotOverlapText(page: Page): Promise<void> {
  const result = await page.evaluate(() => {
    const nav = [...document.querySelectorAll<HTMLElement>(".rail, .tabbar")].find((node) => {
      const style = getComputedStyle(node);
      return style.display !== "none" && style.visibility !== "hidden";
    });
    if (!nav) return { missing: true, hits: [] as string[] };
    const navBox = nav.getBoundingClientRect();
    const hits: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let current = walker.nextNode();
    while (current) {
      const text = current.textContent?.trim() ?? "";
      const parent = current.parentElement;
      if (text && parent && !parent.closest(".rail, .tabbar, .sheet, script, style")) {
        const range = document.createRange();
        range.selectNodeContents(current);
        const box = range.getBoundingClientRect();
        const scroller = parent.closest(".content, .pane") ?? document.documentElement;
        const clip = scroller.getBoundingClientRect();
        const visible =
          box.width > 0 &&
          box.height > 0 &&
          box.bottom > clip.top &&
          box.top < clip.bottom &&
          box.right > clip.left &&
          box.left < clip.right;
        const shown = {
          left: Math.max(box.left, clip.left),
          right: Math.min(box.right, clip.right),
          top: Math.max(box.top, clip.top),
          bottom: Math.min(box.bottom, clip.bottom),
        };
        const overlap = !(shown.right <= navBox.left || shown.left >= navBox.right || shown.bottom <= navBox.top || shown.top >= navBox.bottom);
        if (visible && overlap) hits.push(text.slice(0, 80));
      }
      current = walker.nextNode();
    }
    return { missing: false, hits };
  });
  expect(result.missing).toBe(false);
  expect(result.hits).toEqual([]);
}

for (const viewport of VIEWPORTS) {
  for (const hash of TABS) {
    test(`no horizontal scroll ${viewport.name} ${hash}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openHub(page, hash);
      await assertNoHorizontalScroll(page);
    });

    test(`nav does not overlap text ${viewport.name} ${hash}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openHub(page, hash);
      await assertNavDoesNotOverlapText(page);
    });

    test(`content reaches the rail ${viewport.name} ${hash}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openHub(page, hash);
      await assertContentReachesRail(page, viewport.width);
    });

    test(`no two-tab pairing ${viewport.name} ${hash}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openHub(page, hash);
      const headings = await page.locator("h1").allTextContents();
      expect(headings).toHaveLength(1);
      if (viewport.name === "inner-landscape") {
        await expect(page.locator(".panes .pane")).toHaveCount(2);
        await expect(page.locator(".screen")).toHaveAttribute("data-tab", hash.replace("#/", ""));
      } else {
        await expect(page.locator(".panes")).toHaveCount(0);
      }
    });
  }
}

test("compact rail stays 70px on outer and landscape", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/today");
  await expect.poll(async () => (await page.locator(".rail").boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(68);
  const outer = await page.waitForFunction(() => {
    const el = document.querySelector(".rail");
    return el ? { width: el.getBoundingClientRect().width } : false;
  }).then((h) => h.jsonValue()) as { width: number };
  expect(outer?.width).toBeLessThanOrEqual(72);
  await expect(page.locator(".tabbar")).toBeHidden();

  await page.setViewportSize({ width: 951, height: 669 });
  await expect(page.locator(".rail")).toBeVisible();
  await expect.poll(async () => (await page.locator(".rail").boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(68);
  await expect.poll(async () => (await page.locator(".rail").boundingBox())?.width ?? 0).toBeLessThanOrEqual(72);
  const innerWidth = await page.locator(".rail").evaluate((node) => node.getBoundingClientRect().width);
  expect(Math.abs(innerWidth - (outer?.width ?? 0))).toBeLessThanOrEqual(1);
});

test("portrait uses a compact bottom tab bar", async ({ page }) => {
  await page.setViewportSize({ width: 669, height: 951 });
  await openHub(page, "#/today");
  await expect(page.locator(".rail")).toBeHidden();
  await expect(page.locator(".tabbar")).toBeVisible();
  const bar = await page.locator(".tabbar").boundingBox();
  expect(bar?.height).toBeGreaterThanOrEqual(52);
  expect(bar?.height).toBeLessThanOrEqual(60);
  expect(bar?.width ?? 0).toBeLessThan(669 - 24);
  const icon = await page.locator(".tabbar .tab svg").first().boundingBox();
  expect(icon?.width).toBeGreaterThanOrEqual(22);
  expect(icon?.width).toBeLessThanOrEqual(26);
});

test("nav switches live when rotating to portrait", async ({ page }) => {
  await page.setViewportSize({ width: 951, height: 669 });
  await openHub(page, "#/today");
  await expect(page.locator(".rail")).toBeVisible();
  await page.setViewportSize({ width: 669, height: 951 });
  await expect(page.locator(".tabbar")).toBeVisible();
  await expect(page.locator(".rail")).toBeHidden();
  await page.setViewportSize({ width: 951, height: 669 });
  await expect(page.locator(".rail")).toBeVisible();
  await expect(page.locator(".tabbar")).toBeHidden();
});

test("text size does not enlarge the rail", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/settings");
  const before = await page.locator(".rail").boundingBox();
  await page.locator("[data-action='settings-cat'][data-cat='text']").click();
  await page.locator("[data-action='text-size'][data-size='xlarge']").click();
  await page.locator("[data-action='settings-back']").click();
  const after = await page.locator(".rail").boundingBox();
  expect(after?.width).toBe(before?.width);
  const tab = await page.locator(".rail .tab").first().boundingBox();
  expect(tab?.height ?? 0).toBeGreaterThanOrEqual(44);
});

test("checking a set does not jump scroll to the top", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/workouts");
  const scroller = page.locator("[data-scroll='main']");
  await scroller.evaluate((node) => {
    node.scrollTop = 240;
  });
  const before = await scroller.evaluate((node) => node.scrollTop);
  expect(before).toBeGreaterThan(100);
  await page.locator("[data-action='toggle-set']").nth(4).evaluate((node) => (node as HTMLButtonElement).click());
  const after = await scroller.evaluate((node) => node.scrollTop);
  expect(after).toBe(before);
});

test("checking a schedule row does not jump scroll to the top", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/schedule");
  const scroller = page.locator("[data-scroll='main']");
  await scroller.evaluate((node) => {
    node.scrollTop = 240;
  });
  const target = page.locator("[data-action='toggle-check']").nth(6);
  const before = await scroller.evaluate((node) => node.scrollTop);
  expect(before).toBeGreaterThan(100);
  await target.evaluate((node) => (node as HTMLButtonElement).click());
  const after = await scroller.evaluate((node) => node.scrollTop);
  expect(after).toBe(before);
});

test("rail swipe changes tabs on the folded screen", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/today");
  const rail = page.locator(".rail");
  const box = await rail.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;
  await page.mouse.move(box.x + box.width / 2, box.y + 28);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 28, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
});

test("content swipe changes to the adjacent tab", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/today");
  await page.mouse.move(220, 340);
  await page.mouse.down();
  await page.mouse.move(80, 344, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("heading", { name: "Sample Strength" })).toBeVisible();
});

test("unfolded Today uses list-detail with Weather selected", async ({ page }) => {
  await page.setViewportSize({ width: 951, height: 669 });
  await openHub(page, "#/today");
  await expect(page.locator(".content")).toHaveCount(0);
  await expect(page.locator("[data-today-layout='list-detail']")).toBeVisible();
  await expect(page.locator(".panes .pane")).toHaveCount(2);
  const left = page.locator(".pane.left");
  await expect(left.locator("[data-card='weather']")).toBeVisible();
  await expect(left.locator("[data-card='budget']")).toBeVisible();
  await expect(left.locator("[data-card='glance']")).toBeVisible();
  await expect(left.locator("[data-card='reminders']")).toBeVisible();
  await expect(left.locator("[data-card='coursera']")).toBeVisible();
  await expect(left.locator("[data-card='alerts']")).toBeVisible();
  await expect(left.locator("[data-card='weather']")).toHaveClass(/selected/);
  await expect(page.locator("[data-today-detail='weather']")).toContainText("Hourly");
  await expect(page.locator("[data-today-detail='weather']")).toContainText("06:00");
  await left.locator("[data-card='budget']").click();
  await expect(page.locator("[data-today-detail='budget']")).toContainText("Spending By Category");
  await expect(page.locator("[data-today-detail='budget']")).toContainText("Sample groceries");
  await left.locator("[data-card='coursera']").click();
  await expect(page.locator("[data-today-detail='coursera']")).toContainText("Practice quiz");
  await expect(page.locator("[data-today-detail='coursera']")).toContainText("Overdue");
});

test("money right pane follows the segment on unfolded landscape", async ({ page }) => {
  await page.setViewportSize({ width: 951, height: 669 });
  await openHub(page, "#/money");
  await expect(page.locator("[data-money-right='overview']")).toContainText("Generated from your data");
  await page.locator("[data-action='money-view'][data-view='transactions']").click();
  await expect(page.locator("[data-money-right='transactions']")).toContainText("Sample Market");
  await expect(page.locator(".pane.left")).toContainText("Net Worth");
  await page.locator("[data-action='money-view'][data-view='upcoming']").click();
  await expect(page.locator("[data-money-right='upcoming']")).toContainText("Next 7 Days");
  await expect(page.locator("[data-money-right='upcoming']")).toContainText("Sample internet");
  await page.locator("[data-action='money-view'][data-view='accounts']").click();
  await expect(page.locator("[data-money-right='accounts']")).toContainText("Sample TSP");
  await expect(page.locator("[data-action='money-view'][data-view='budget']")).toHaveCount(0);
});

async function budgetStatusColors(page: Page): Promise<{ text: string; dot: string; className: string }> {
  return page.locator(".budget-card .status").first().evaluate((el) => {
    const dot = el.querySelector(".dot");
    return {
      text: getComputedStyle(el).color,
      dot: dot ? getComputedStyle(dot).backgroundColor : "",
      className: el.className,
    };
  });
}

async function openTodayWithSpend(page: Page, spent: number, paceStatus: string): Promise<void> {
  await page.route("**/snapshot.json", async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ...sampleSnapshot,
        money: { ...sampleSnapshot.money, spent, paceStatus },
      }),
    });
  });
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/today");
}

test("budget status dot is green under target", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/today");
  const under = await budgetStatusColors(page);
  expect(under.className).not.toMatch(/\b(watch|over)\b/);
  expect(under.dot).toBe(under.text);
});

test("budget status dot is orange between target and cap", async ({ page }) => {
  await openTodayWithSpend(page, 980, "watch");
  const watch = await budgetStatusColors(page);
  expect(watch.className).toMatch(/\bwatch\b/);
  expect(watch.dot).toBe(watch.text);
});

test("budget status dot is red over the cap", async ({ page }) => {
  await openTodayWithSpend(page, 1200, "over");
  const over = await budgetStatusColors(page);
  expect(over.className).toMatch(/\bover\b/);
  expect(over.dot).toBe(over.text);
  await expect(page.locator(".budget-card .status")).toContainText("Over the cap");
});

test("money overview header is just Overview", async ({ page }) => {
  await page.setViewportSize({ width: 951, height: 669 });
  await openHub(page, "#/money");
  await expect(page.locator(".pane.left .hdr").first()).toHaveText("Overview");
  await expect(page.getByText("Always on the left")).toHaveCount(0);
});

test("unfolded Today budget detail does not repeat the budget card", async ({ page }) => {
  await page.setViewportSize({ width: 951, height: 669 });
  await openHub(page, "#/today");
  await page.locator("[data-card='budget']").click();
  await expect(page.locator(".pane.left .budget-card")).toContainText("March Budget");
  await expect(page.locator("[data-today-detail='budget'] .budget-card")).toHaveCount(0);
  await expect(page.locator("[data-today-detail='budget']")).toContainText("Spending By Category");
  await expect(page.locator("[data-today-detail='budget']")).toContainText("Daily allowance left");
  await expect(page.locator("[data-today-detail='budget']").getByRole("button", { name: "Open Money" })).toBeVisible();
});

test("folded Today weather and budget cards open detail sheets and keep scroll", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/today");
  await expect(page.locator("[data-action='today-sheet'][data-card='weather'] .chev")).toBeVisible();
  await expect(page.locator("[data-action='today-sheet'][data-card='budget'] .chev")).toBeVisible();
  await page.locator("[data-action='today-sheet'][data-card='weather']").click();
  await expect(page.locator(".today-sheet")).toBeVisible();
  await expect(page.locator(".today-sheet")).toContainText("High");
  await expect(page.locator(".today-sheet")).toContainText("68°");
  await expect(page.locator(".today-sheet")).toContainText("Hourly");
  await expect(page.locator(".today-sheet")).toContainText("06:00");
  await page.locator(".today-sheet [data-action='close-sheet']").click();
  await expect(page.locator(".today-sheet")).toHaveCount(0);

  const content = page.locator(".content");
  await content.evaluate((node) => {
    node.scrollTop = 180;
  });
  const before = await content.evaluate((node) => node.scrollTop);
  expect(before).toBeGreaterThan(40);
  await page.locator("[data-action='today-sheet'][data-card='budget']").click();
  await expect(page.locator(".today-sheet")).toContainText("Daily allowance left");
  await expect(page.locator(".today-sheet")).toContainText("Spending By Category");
  await expect(page.locator(".today-sheet")).toContainText("Sample groceries");
  await expect(page.locator(".today-sheet").getByRole("button", { name: "Open Money" })).toBeVisible();
  await page.locator(".today-sheet [data-action='close-sheet']").click();
  await expect(page.locator(".today-sheet")).toHaveCount(0);
  const after = await content.evaluate((node) => node.scrollTop);
  expect(after).toBe(before);
});

test("folded Today glance and reminders cards open detail sheets", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/today");
  await page.locator("[data-action='today-sheet'][data-card='glance']").click();
  await expect(page.locator(".today-sheet")).toContainText("Today At A Glance");
  await expect(page.locator(".today-sheet")).toContainText("Sample Strength from 5:40 to 6:25 AM.");
  await page.locator(".today-sheet [data-action='close-sheet']").click();
  await page.locator("[data-action='today-sheet'][data-card='reminders']").click();
  await expect(page.locator(".today-sheet")).toContainText("Sample: Pay credit card");
  await page.locator(".today-sheet [data-action='close-sheet']").click();
  await expect(page.locator(".today-sheet")).toHaveCount(0);
});

test("bad-day minimum sits after warm-up and before the main exercises", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/workouts");
  const order = await page.locator(".ghdr span:first-child, .hdr span:first-child").allTextContents();
  const warmup = order.findIndex((text) => /warm-up/i.test(text));
  const badDay = order.findIndex((text) => text === "Bad-Day Minimum");
  const main = order.findIndex((text) => text.startsWith("Superset"));
  expect(warmup).toBeGreaterThanOrEqual(0);
  expect(badDay).toBeGreaterThan(warmup);
  expect(main).toBeGreaterThan(badDay);
});

test("folded schedule shows a short title and expands the detail on tap", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/schedule");
  const row = page.locator("[data-action='expand-block']", { hasText: "Sample payday check" });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("review sample balances");
  await expect(page.getByText("Sample oatmeal, fruit, and coffee.")).toHaveCount(0);
  await row.click();
  await expect(row).toContainText("Look over the sample checking and card balances.");
});

test("unfolded schedule keeps the long detail in the right pane", async ({ page }) => {
  await page.setViewportSize({ width: 951, height: 669 });
  await openHub(page, "#/schedule");
  await expect(page.locator(".pane.left")).toContainText("Breakfast");
  await expect(page.locator(".pane.left")).not.toContainText("Sample oatmeal, fruit, and coffee.");
  await page.locator("[data-action='select-block']", { hasText: "Breakfast" }).click();
  await expect(page.locator(".pane.right")).toContainText("Sample oatmeal, fruit, and coffee.");
});

test("folded money overview ends with analysis and hides bills and holdings", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/money");
  await expect(page.getByRole("button", { name: "Upcoming" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Budget" })).toHaveCount(0);
  await expect(page.getByText("Brief Analysis")).toBeVisible();
  await expect(page.getByText("Based on data from")).toBeVisible();
  await expect(page.getByText("See Upcoming")).toBeVisible();
  await expect(page.getByText("Holdings")).toHaveCount(0);
  await expect(page.getByText("Upcoming bills")).toHaveCount(0);
  await expect(page.locator(".spark-ticks")).toContainText("Jan");
  await page.getByRole("button", { name: "Upcoming" }).click();
  await expect(page.getByText("Next 7 Days")).toBeVisible();
  await expect(page.getByText("This Month")).toBeVisible();
  await expect(page.getByText("Later")).toBeVisible();
  await expect(page.locator(".li", { hasText: "Sample insurance" })).toContainText("estimated");
});

test("weather detail falls back to daily high low and conditions", async ({ page }) => {
  await page.route("**/snapshot.json", async (route) => {
    const weather = { ...(sampleSnapshot.today.weather ?? {}) };
    delete weather.hourly;
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        ...sampleSnapshot,
        today: { ...sampleSnapshot.today, weather },
      }),
    });
  });
  await page.setViewportSize({ width: 951, height: 669 });
  await openHub(page, "#/today");
  await expect(page.locator("[data-today-detail='weather']")).toContainText("High");
  await expect(page.locator("[data-today-detail='weather']")).toContainText("68°");
  await expect(page.locator("[data-today-detail='weather']")).toContainText("Low");
  await expect(page.locator("[data-today-detail='weather']")).toContainText("51°");
  await expect(page.locator("[data-today-detail='weather']")).toContainText("Mostly cloudy");
  await expect(page.getByText("Hourly detail is not in this snapshot")).toHaveCount(0);
});

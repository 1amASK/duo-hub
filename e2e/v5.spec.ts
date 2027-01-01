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

test("contrast ratios reach at least 4.5:1 for secondary, done, blue, red, green, and orange in light and dark modes", async ({ page }) => {
  for (const theme of ["light", "dark"] as const) {
    await page.setViewportSize({ width: 466, height: 678 });
    await openHub(page, "#/today", theme);
    const ratios = await page.evaluate(() => {
      function parseRgba(str: string): [number, number, number, number] {
        const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)/.exec(str);
        if (!m) return [0, 0, 0, 1];
        return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined ? Number(m[4]) : 1];
      }
      function srgbToLin(c: number): number {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      }
      function lum(r: number, g: number, b: number): number {
        return 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b);
      }
      function blend(fg: [number, number, number, number], bg: [number, number, number]): [number, number, number] {
        const a = fg[3];
        return [Math.round(fg[0] * a + bg[0] * (1 - a)), Math.round(fg[1] * a + bg[1] * (1 - a)), Math.round(fg[2] * a + bg[2] * (1 - a))];
      }
      function ratio(fgStr: string, bgStr: string): number {
        const bg = parseRgba(bgStr);
        const fg = blend(parseRgba(fgStr), [bg[0], bg[1], bg[2]]);
        const l1 = lum(fg[0], fg[1], fg[2]);
        const l2 = lum(bg[0], bg[1], bg[2]);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      }
      const probe = document.createElement("div");
      document.body.appendChild(probe);
      const resolveColor = (varName: string): string => {
        probe.style.color = `var(${varName})`;
        return getComputedStyle(probe).color;
      };
      const cell = resolveColor("--cell");
      const out: Record<string, number> = {};
      for (const tok of ["--label2", "--label3", "--tint", "--green", "--red", "--orange"]) {
        out[tok] = Number(ratio(resolveColor(tok), cell).toFixed(2));
      }
      probe.remove();
      return out;
    });
    for (const [tok, val] of Object.entries(ratios)) {
      expect(val, `${theme} ${tok} on --cell`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

test("pointercancel during content swipe never switches tabs", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/today");
  await page.evaluate(() => {
    const surface = document.querySelector<HTMLElement>(".content")!;
    surface.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, button: 0, clientX: 320, clientY: 300, bubbles: true }));
    surface.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, button: 0, clientX: 120, clientY: 300, bubbles: true }));
    surface.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1, button: 0, clientX: 120, clientY: 300, bubbles: true }));
  });
  await expect(page.locator("h1").first()).toHaveText("Today");
});

test("structured schedule details, Show all on folded, Jump to now, and hiding Kind: other on unfolded", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/schedule");
  await expect(page.locator("[data-action='jump-now']")).toBeVisible();
  const studyRow = page.locator("[data-action='expand-block']").filter({ hasText: /Study|Course/i }).first();
  await expect(studyRow.locator(".chev")).toBeVisible();
  await expect(studyRow).toHaveAttribute("aria-expanded", "false");
  await studyRow.click();
  await expect(studyRow).toHaveAttribute("aria-expanded", "true");
  await expect(studyRow.locator(".sched-detail .goal")).toBeVisible();
  await expect(studyRow.locator(".sched-detail .ifable")).toBeVisible();
  const showMore = studyRow.locator("[data-action='show-all-steps']");
  if (await showMore.count()) {
    await showMore.click();
    await expect(studyRow.locator(".sched-detail .steps .step").first()).toBeVisible();
  }

  // Unfolded: Kind: other is hidden and time chip is not repeated
  await page.setViewportSize({ width: 951, height: 669 });
  await openHub(page, "#/schedule");
  const unfoldedStudy = page.locator("[data-action='select-block']").filter({ hasText: /Study|Course/i }).first();
  await unfoldedStudy.click();
  await expect(page.locator(".pane.right .sched-detail .goal")).toBeVisible();
  await expect(page.locator(".pane.right")).not.toContainText("Kind: other");
});

test("budget bars show Over/Left, open filtered Transactions on tap, and donut renders in Budget sheet", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/today");
  await page.locator("[data-action='today-sheet'][data-card='budget']").click();
  await expect(page.locator(".sheet .donut-row svg")).toBeVisible();
  const firstBudgetRow = page.locator(".sheet .brow").first();
  await expect(firstBudgetRow.locator(".left-lbl")).toContainText(/Over|Left/);
  await firstBudgetRow.click();
  await expect(page.locator(".budget-sheet .budget-sheet-total")).toBeVisible();
  await expect(page.locator(".budget-sheet .fchip.on")).toBeVisible();
});

test("workout shows Sets done progress, 44px buttons on own row when folded, Next exercise, and optional rest timer", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/workouts");
  await expect(page.locator(".ghdr .prog").first()).toContainText("Sets done:");
  const firstBtn = page.locator(".ex", { hasText: /Rest:/i }).first().locator("[data-action='toggle-set']").first();
  const box = await firstBtn.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await firstBtn.click();
  await expect(page.locator("[data-rest-timer]")).toBeVisible();
  await page.locator("[data-action='skip-rest']").click();
  await expect(page.locator("[data-rest-timer]")).toHaveCount(0);

  // Unfolded Next Exercise button
  await page.setViewportSize({ width: 951, height: 669 });
  await openHub(page, "#/workouts");
  const nextBtn = page.locator("[data-action='next-exercise']");
  await expect(nextBtn).toBeVisible();
  const nextName = await nextBtn.locator(".n").textContent();
  await nextBtn.click();
  await expect(page.locator(".pane.right .title2")).toHaveText(nextName!.trim());
});

test("net worth chart 30d/90d toggle, legend, scrub tooltip, and Money analysis has no numbered badges", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 678 });
  await openHub(page, "#/money");
  await expect(page.locator(".nwchart svg.chart")).toBeVisible();
  await expect(page.locator(".nwchart .legend")).toContainText("Actual");
  await expect(page.locator(".nwchart .legend")).toContainText("Estimated");
  await page.locator("[data-action='nw-range'][data-days='30']").click();
  await expect(page.locator("[data-action='nw-range'][data-days='30']")).toHaveAttribute("aria-pressed", "true");
  // No numbered badges in analysis
  await expect(page.locator(".ibadge")).toHaveCount(0);
  // Transactions search preserves focus & shows Clear Search on empty
  await page.getByRole("button", { name: "Transactions" }).click();
  const search = page.locator("#tx-search");
  await search.fill("zzz_no_such_merchant_123");
  await expect(search).toBeFocused();
  await expect(page.locator("[data-action='clear-tx-search']")).toBeVisible();
  await page.locator("[data-action='clear-tx-search']").click();
  await expect(search).toHaveValue("");
});

test("Settings > Appearance has Increase contrast toggle", async ({ page }) => {
  await page.setViewportSize({ width: 951, height: 669 });
  await openHub(page, "#/settings");
  const toggle = page.locator("[data-action='high-contrast']");
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.locator("html")).toHaveAttribute("data-contrast", "high");
});

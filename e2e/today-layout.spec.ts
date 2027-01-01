import { expect, test, type Page } from "@playwright/test";

const layouts = [
  { name: "folded", width: 390, height: 844 },
  { name: "unfolded portrait", width: 884, height: 1104 },
  { name: "unfolded landscape", width: 1104, height: 884 },
];

async function cardFill(page: Page) {
  return page.evaluate(() => {
    const results: { card: string; ratio: number; chevronGap: number | null }[] = [];
    const cards = [...document.querySelectorAll<HTMLElement>(".weather-card, .budget-card, .glance-card, .reminders-card, .nextup, .today-pick")];
    for (const card of cards) {
      if (card.getClientRects().length === 0) continue;
      const cs = getComputedStyle(card);
      const padL = parseFloat(cs.paddingLeft) || 0;
      const padR = parseFloat(cs.paddingRight) || 0;
      const rect = card.getBoundingClientRect();
      const contentLeft = rect.left + padL + (parseFloat(cs.borderLeftWidth) || 0);
      const contentRight = rect.right - padR - (parseFloat(cs.borderRightWidth) || 0);
      const contentW = contentRight - contentLeft;
      const chev = card.querySelector<HTMLElement>(":scope > .chev, :scope .status-row > .chev");
      const kids = [...card.children] as HTMLElement[];
      let left = Infinity;
      let right = -Infinity;
      for (const t of kids) {
        if (t.classList.contains("chev") || t.getClientRects().length === 0) continue;
        const b = t.getBoundingClientRect();
        left = Math.min(left, b.left);
        right = Math.max(right, b.right);
        for (const inner of t.querySelectorAll<HTMLElement>(".glance-list, .glance-list > li")) {
          const ib = inner.getBoundingClientRect();
          left = Math.min(left, ib.left);
          right = Math.max(right, ib.right);
        }
      }
      let widest = right > left ? right - left : 0;
      if (widest === 0) widest = contentW;
      const label = card.className.split(" ").filter((c) => c && c !== "card" && c !== "tappable" && c !== "selected").join(" ") || "card";
      let chevronGap: number | null = null;
      if (chev) chevronGap = contentRight - chev.getBoundingClientRect().right;
      let listRatio = widest / contentW;
      const list = card.querySelector<HTMLElement>(".glance-list");
      if (list) listRatio = list.getBoundingClientRect().width / contentW;
      results.push({ card: label, ratio: list ? listRatio : widest / contentW, chevronGap });
    }
    return results;
  });
}

for (const layout of layouts) {
  test("Today cards fill their width on " + layout.name, async ({ page }) => {
    await page.setViewportSize({ width: layout.width, height: layout.height });
    await page.goto("/");
    await page.locator('.glance-card, .weather-card').first().waitFor();
    const rows = await cardFill(page);
    expect(rows.length).toBeGreaterThan(0);
    const glance = rows.filter((r) => r.card.includes("glance"));
    expect(glance.length, "glance card present").toBeGreaterThan(0);
    for (const r of glance) expect(r.ratio, "glance width " + r.ratio.toFixed(2)).toBeGreaterThanOrEqual(0.9);
    for (const r of rows) {
      expect(r.ratio, r.card + " width " + r.ratio.toFixed(2)).toBeGreaterThanOrEqual(0.9);
      if (r.chevronGap !== null) expect(r.chevronGap, r.card + " chevron gap " + r.chevronGap.toFixed(1)).toBeLessThanOrEqual(4);
    }
    await expect(page.getByText("optional link only")).toHaveCount(0);
    const next = page.locator(".nextup .s");
    if (await next.count()) {
      const text = (await next.first().textContent()) ?? "";
      expect(text).toMatch(/Starts in|Ends in|Happening now|Starting now/);
    }
  });
}

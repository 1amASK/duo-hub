import { expect, test, type Page } from "@playwright/test";

async function visibleNav(page: Page) {
  return page.evaluate(() => {
    const navs = [...document.querySelectorAll<HTMLElement>(".rail, .tabbar")];
    const nav = navs.find((node) => getComputedStyle(node).display !== "none");
    if (!nav) return null;
    const tabs = [...nav.querySelectorAll<HTMLElement>(".tab")].map((tab) => {
      const box = tab.getBoundingClientRect();
      return { tab: tab.dataset.tab ?? "", x: box.left + box.width / 2, y: box.top + box.height / 2, left: box.left, top: box.top, width: box.width, height: box.height };
    });
    return { kind: nav.classList.contains("rail") ? "rail" : "tabbar", tabs };
  });
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.evaluate(({ from, to }) => {
    const navs = [...document.querySelectorAll<HTMLElement>(".rail, .tabbar")];
    const nav = navs.find((node) => getComputedStyle(node).display !== "none")!;
    const fire = (type: string, x: number, y: number) => {
      nav.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: "touch", button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    };
    fire("pointerdown", from.x, from.y);
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      fire("pointermove", from.x + (to.x - from.x) * (i / steps), from.y + (to.y - from.y) * (i / steps));
    }
    fire("pointerup", to.x, to.y);
  }, { from, to });
}

async function expectCss(page: Page, selector: string) {
  await expect.poll(async () => page.locator(selector).first().evaluate((node) => {
    const style = getComputedStyle(node);
    return style.userSelect || style.getPropertyValue("-webkit-user-select");
  })).toBe("none");
  const css = await page.locator(selector).first().evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      userSelect: style.userSelect || style.getPropertyValue("-webkit-user-select"),
      callout: style.getPropertyValue("-webkit-touch-callout"),
      tap: style.getPropertyValue("-webkit-tap-highlight-color"),
      touchAction: style.touchAction,
    };
  });
  await expect.poll(async () => page.locator(selector).first().evaluate((node) => {
    const style = getComputedStyle(node);
    return style.userSelect || style.getPropertyValue("-webkit-user-select");
  }), { message: selector + " user-select" }).toBe("none");
  expect(css.touchAction, selector + " touch-action").toBe("none");
  expect(["none", "transparent", "rgba(0, 0, 0, 0)"], selector + " tap highlight " + css.tap).toContain(css.tap);
  if (css.callout) expect(css.callout, selector + " callout").toBe("none");
}

const views = [
  { name: "bottom bar", width: 884, height: 1104, kind: "tabbar" },
  { name: "landscape rail", width: 1104, height: 884, kind: "rail" },
  { name: "folded rail", width: 466, height: 678, kind: "rail" },
];

for (const view of views) {
  test("switcher CSS blocks selection on the " + view.name, async ({ page }) => {
    await page.setViewportSize({ width: view.width, height: view.height });
    await page.goto("/#/today");
    await page.locator("h1").first().waitFor();
    const nav = await visibleNav(page);
    expect(nav?.kind).toBe(view.kind);
    await expectCss(page, view.kind === "rail" ? ".rail" : ".tabbar");
    await expectCss(page, (view.kind === "rail" ? ".rail" : ".tabbar") + " .tab");
  });

  test("drag scrub selects the tab under the finger on the " + view.name, async ({ page }) => {
    await page.setViewportSize({ width: view.width, height: view.height });
    await page.goto("/#/today");
    await page.locator("h1").first().waitFor();
    const nav = await visibleNav(page);
    expect(nav?.kind).toBe(view.kind);
    const tabs = nav!.tabs;
    const from = tabs[0];
    const to = tabs[3];
    await page.evaluate(({ from, to }) => {
      const navs = [...document.querySelectorAll<HTMLElement>(".rail, .tabbar")];
      const node = navs.find((item) => getComputedStyle(item).display !== "none")!;
      const fire = (type: string, x: number, y: number) => {
        node.dispatchEvent(new PointerEvent(type, { pointerId: 3, pointerType: "touch", button: 0, buttons: 1, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      };
      fire("pointerdown", from.x, from.y);
      fire("pointermove", (from.x + to.x) / 2, (from.y + to.y) / 2);
      (window as unknown as { __pill?: string }).__pill = node.querySelector<HTMLElement>(".nav-capsule")?.style.opacity ?? "";
    }, { from, to });
    const opacity = await page.evaluate(() => (window as unknown as { __pill?: string }).__pill);
    expect(opacity).toBe("1");
    await page.evaluate(({ to }) => {
      const navs = [...document.querySelectorAll<HTMLElement>(".rail, .tabbar")];
      const node = navs.find((item) => getComputedStyle(item).display !== "none")!;
      node.dispatchEvent(new PointerEvent("pointerup", { pointerId: 3, pointerType: "touch", button: 0, clientX: to.x, clientY: to.y, bubbles: true, cancelable: true }));
    }, { to });
    await expect(page.locator((view.kind === "rail" ? ".rail" : ".tabbar") + ' .tab.on')).toHaveAttribute("data-tab", to.tab);
  });

  test("20 rapid switcher drags all land on the " + view.name, async ({ page }) => {
    await page.setViewportSize({ width: view.width, height: view.height });
    await page.goto("/#/today");
    await page.locator("h1").first().waitFor();
    for (let i = 0; i < 20; i++) {
      const nav = await visibleNav(page);
      const tabs = nav!.tabs;
      const target = tabs[(i * 2 + 1) % tabs.length];
      const startTab = tabs[i % tabs.length];
      const from = {
        x: startTab.left + startTab.width * (0.25 + (i % 3) * 0.25),
        y: startTab.top + startTab.height * (0.3 + (i % 2) * 0.4),
      };
      await drag(page, from, { x: target.x, y: target.y });
      await expect(page.locator((view.kind === "rail" ? ".rail" : ".tabbar") + " .tab.on"), "drag " + i).toHaveAttribute("data-tab", target.tab);
    }
  });
}

test("quick tap on a tab still switches", async ({ page }) => {
  await page.setViewportSize({ width: 1104, height: 884 });
  await page.goto("/#/today");
    await page.locator("h1").first().waitFor();
  await page.locator('.rail .tab[data-tab="money"]').click();
  await expect(page.locator('.rail .tab[data-tab="money"]')).toHaveClass(/on/);
});

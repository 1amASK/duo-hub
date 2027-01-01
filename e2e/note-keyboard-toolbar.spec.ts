import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block", hasTouch: true });

async function keyboard(page: Page, height: number, offsetTop: number, event: "resize" | "scroll" = "resize") {
  await page.evaluate(({ height, offsetTop, event }) => {
    const v = (window as unknown as { mockViewport: EventTarget & { height: number; offsetTop: number } }).mockViewport;
    v.height = height;
    v.offsetTop = offsetTop;
    v.dispatchEvent(new Event(event));
  }, { height, offsetTop, event });
}

test("work notes toolbar floats above the keyboard and returns when the keyboard closes", async ({ page }) => {
  await page.addInitScript(() => {
    class MockViewport extends EventTarget {
      width = window.innerWidth;
      height = window.innerHeight;
      offsetTop = 0;
      offsetLeft = 0;
      pageTop = 0;
      pageLeft = 0;
      scale = 1;
    }
    const viewport = new MockViewport();
    (window as unknown as { mockViewport: MockViewport }).mockViewport = viewport;
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
  });

  await page.goto("/");
  await page.locator('[data-action="tab"][data-tab="reminders"]').first().click();
  const editor = page.locator("#work-note-textarea");
  const toolbar = page.getByRole("toolbar", { name: "Note List Tools" });
  await expect(async () => {
    await editor.scrollIntoViewIfNeeded({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
  await expect(toolbar).toHaveCSS("position", "static");
  await editor.click();
  await page.keyboard.type("Sample note");
  await expect(toolbar).toHaveCSS("position", "static");

  await keyboard(page, 500, 0);
  await expect(toolbar).toHaveCSS("position", "fixed");
  await expect.poll(async () => {
    const box = await toolbar.boundingBox();
    return box ? Math.round(box.y + box.height) : 0;
  }).toBe(492);

  const centered = (await toolbar.boundingBox())!;
  expect(Math.abs(centered.x + centered.width / 2 - 390 / 2)).toBeLessThanOrEqual(2);

  for (const name of ["Outdent", "Indent", "Bullet"]) {
    const button = toolbar.getByRole("button", { name, exact: true });
    await expect(button).toBeVisible();
    const box = (await button.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  // The floating toolbar must be the element actually receiving taps.
  expect(await toolbar.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return Boolean(hit && el.contains(hit));
  })).toBe(true);

  await keyboard(page, 500, 70, "scroll");
  await expect.poll(async () => {
    const box = await toolbar.boundingBox();
    return box ? Math.round(box.y + box.height) : 0;
  }).toBe(562);
  await keyboard(page, 440, 0);
  await expect.poll(async () => {
    const box = await toolbar.boundingBox();
    return box ? Math.round(box.y + box.height) : 0;
  }).toBe(432);

  const indent = toolbar.getByRole("button", { name: "Indent", exact: true });
  const prevented = await indent.evaluate((el) => {
    const pointer = new PointerEvent("pointerdown", { bubbles: true, cancelable: true });
    const mouse = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    el.dispatchEvent(pointer);
    el.dispatchEvent(mouse);
    return [pointer.defaultPrevented, mouse.defaultPrevented];
  });
  expect(prevented).toEqual([true, true]);

  await indent.tap();
  await expect(editor.locator('.note-line.bullet[data-level="1"]')).toHaveCount(1);
  await expect(editor).toBeFocused();
  await toolbar.getByRole("button", { name: "Outdent", exact: true }).tap();
  await expect(editor.locator('.note-line.bullet[data-level="0"]')).toHaveCount(1);
  await expect(editor).toBeFocused();
  await toolbar.getByRole("button", { name: "Bullet", exact: true }).tap();
  await expect(editor.locator(".note-line.plain")).toHaveCount(1);
  await expect(editor).toBeFocused();

  // iOS can dismiss the keyboard without removing focus from the editor.
  await keyboard(page, 844, 0);
  await expect(editor).toBeFocused();
  await expect(page.locator(".rem-note-card .note-toolbar")).toHaveCSS("position", "static");
  await expect(page.locator(".note-toolbar-placeholder")).toHaveCount(0);

  await keyboard(page, 500, 0);
  await expect(toolbar).toHaveCSS("position", "fixed");
  await editor.blur();
  await expect(page.locator(".rem-note-card .note-toolbar")).toHaveCSS("position", "static");
  await expect(toolbar).toHaveCount(1);
  await expect(page.locator(".note-toolbar-placeholder")).toHaveCount(0);

  await page.locator('[data-action="tab"][data-tab="today"]').first().click();
  await expect(toolbar).toHaveCount(0);
});


for (const layout of [
  { name: "unfolded side-by-side", width: 1004, height: 714, wide: true },
  { name: "folded phone", width: 390, height: 844, wide: false },
]) {
  test(`work notes toolbar stays above the keyboard while scrolling: ${layout.name}`, async ({ page }) => {
    await page.setViewportSize({ width: layout.width, height: layout.height });
    await page.addInitScript(() => {
      class MockViewport extends EventTarget {
        get width() { return window.innerWidth; }
        height = window.innerHeight;
        offsetTop = 0;
        offsetLeft = 0;
        pageTop = 0;
        pageLeft = 0;
        scale = 1;
      }
      const viewport = new MockViewport();
      (window as unknown as { mockViewport: MockViewport }).mockViewport = viewport;
      Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    });
    await page.goto("/");
    await page.locator('[data-action="tab"][data-tab="reminders"]').first().click();
    const editor = page.locator("#work-note-textarea");
    const toolbar = page.getByRole("toolbar", { name: "Note List Tools" });
    await expect(editor).toBeAttached();
    await editor.click();
    await page.keyboard.type("Sample note");

    const originalPosition = await toolbar.evaluate((el) => ({
      style: el.getAttribute("style"),
      next: el.nextElementSibling?.id ?? null,
    }));

    const visibleHeight = layout.height - 300;
    await keyboard(page, visibleHeight, 0);
    await expect(toolbar).toHaveCSS("position", "fixed");
    await expect(page.locator("body > .note-toolbar-overlay > .note-toolbar")).toHaveCount(1);

    await page.evaluate((wide) => {
      const containers = [...document.querySelectorAll<HTMLElement>("[data-scroll]")];
      for (const container of containers) {
        const spacer = document.createElement("div");
        spacer.className = "test-scroll-spacer";
        spacer.style.cssText = "flex:none;height:1200px;min-height:1200px";
        container.appendChild(spacer);
      }
      // In the folded layout both cards share one content scroller; also give each card its own scrolling.
      if (!wide) {
        for (const selector of [".rem-agenda-card", ".rem-note-card"]) {
          const card = document.querySelector<HTMLElement>(selector + " .rem-collapse-inner") ?? document.querySelector<HTMLElement>(selector);
          if (!card) continue;
          card.dataset.testCardScroll = selector === ".rem-agenda-card" ? "agenda" : "notes";
          card.style.maxHeight = "320px";
          card.style.overflowY = "auto";
          const spacer = document.createElement("div");
          spacer.className = "test-scroll-spacer";
          spacer.style.cssText = "height:800px";
          card.appendChild(spacer);
        }
      }
      document.documentElement.style.overflow = "auto";
      document.body.style.overflow = "auto";
      const spacer = document.createElement("div");
      spacer.className = "test-scroll-spacer";
      spacer.style.cssText = "position:absolute;top:0;left:0;width:1px;height:3000px;pointer-events:none";
      document.body.appendChild(spacer);
    }, layout.wide);

    const settle = () => page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    }));

    const assertPinned = async (offset = 0) => {
      await settle();
      await expect(toolbar).toHaveCount(1);
      await expect(toolbar).toHaveCSS("position", "fixed");
      await expect(editor).toBeFocused();
      const state = await toolbar.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const rail = document.querySelector<HTMLElement>(".rail");
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return {
          left: box.left,
          right: box.right,
          bottom: box.bottom,
          topLevel: el.parentElement?.parentElement === document.body && !document.querySelector("#app")!.contains(el),
          center: window.visualViewport!.offsetLeft + window.visualViewport!.width / 2,
          aboveRail: (() => {
            if (!rail || !rail.getClientRects().length || getComputedStyle(rail).display === "none") return true;
            const r = rail.getBoundingClientRect();
            const left = Math.max(box.left, r.left);
            const right = Math.min(box.right, r.right);
            const top = Math.max(box.top, r.top);
            const bottom = Math.min(box.bottom, r.bottom);
            if (left >= right || top >= bottom) {
              return Number(getComputedStyle(el.parentElement!).zIndex) > Number(getComputedStyle(rail).zIndex);
            }
            const overlapHit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
            return Boolean(overlapHit && el.contains(overlapHit));
          })(),
          hittable: Boolean(hit && el.contains(hit)),
          wide: Boolean(document.querySelector(".split-reminders")),
        };
      });
      expect(state.topLevel).toBe(true);
      expect(state.wide).toBe(layout.wide);
      expect(Math.abs(state.bottom - (visibleHeight + offset - 8))).toBeLessThanOrEqual(1);
      const viewportLeft = await page.evaluate(() => window.visualViewport!.offsetLeft);
      expect(state.left).toBeGreaterThanOrEqual(viewportLeft);
      expect(state.right).toBeLessThanOrEqual(layout.width + viewportLeft);
      expect(Math.abs((state.left + state.right) / 2 - state.center)).toBeLessThanOrEqual(2);
      expect(state.aboveRail).toBe(true);
      expect(state.hittable).toBe(true);
    };

    const scroll = async (selector: string) => {
      for (const position of [180, 0, 300]) {
        const result = await page.locator(selector).evaluate((el, position) => {
          el.scrollTop = position;
          return { top: el.scrollTop, max: el.scrollHeight - el.clientHeight };
        }, position);
        expect(result.max).toBeGreaterThan(0);
        expect(result.top).toBe(Math.min(position, result.max));
        await assertPinned();
      }
    };

    await assertPinned();
    await scroll(layout.wide ? '[data-scroll="right"]' : '[data-test-card-scroll="notes"]');
    if (!layout.wide) await scroll('[data-scroll="main"]');
    await scroll(layout.wide ? '[data-scroll="left"]' : '[data-test-card-scroll="agenda"]');
    if (!layout.wide) {
      await page.locator(".rem-agenda-card").evaluate((el) => {
        const content = el.closest<HTMLElement>(".content")!;
        content.scrollTop += el.getBoundingClientRect().top - content.getBoundingClientRect().top;
      });
      await assertPinned();
    }

    for (const position of [200, 0]) {
      await page.evaluate((position) => window.scrollTo(0, position), position);
      expect(await page.evaluate(() => window.scrollY)).toBe(position);
      await assertPinned();
    }

    // Transforming and moving app containers must not affect the body-level toolbar.
    await page.evaluate(() => {
      for (const el of document.querySelectorAll<HTMLElement>("#app, .screen, [data-scroll]")) {
        el.style.transform = "translateY(-24px)";
      }
    });
    await assertPinned();
    await scroll(layout.wide ? '[data-scroll="right"]' : '[data-scroll="main"]');

    // An inner scroll also recalculates the position if the visual viewport changed silently.
    const notesSelector = layout.wide ? '[data-scroll="right"]' : '[data-scroll="main"]';
    await page.locator(notesSelector).evaluate((el) => {
      const v = (window as unknown as { mockViewport: { offsetTop: number } }).mockViewport;
      v.offsetTop = 40;
      el.scrollTop = 20;
      el.dispatchEvent(new Event("scroll"));
    });
    await assertPinned(40);

    await page.evaluate(() => {
      for (const el of document.querySelectorAll<HTMLElement>("#app, .screen, [data-scroll]")) el.style.transform = "";
    });
    await keyboard(page, visibleHeight, 60, "scroll");
    await assertPinned(60);

    // A horizontal visual-viewport offset changes the center the toolbar follows.
    await page.evaluate(() => {
      const v = (window as unknown as { mockViewport: EventTarget & { offsetLeft: number } }).mockViewport;
      v.offsetLeft = 24;
      v.dispatchEvent(new Event("scroll"));
    });
    await assertPinned(60);
    await page.evaluate(() => {
      const v = (window as unknown as { mockViewport: EventTarget & { offsetLeft: number } }).mockViewport;
      v.offsetLeft = 0;
      v.dispatchEvent(new Event("scroll"));
    });
    await assertPinned(60);

    // Even when the rail overlaps the toolbar, keep the toolbar centered and above it.
    const overlap = await toolbar.evaluate((el) => {
      const rail = document.querySelector<HTMLElement>(".rail")!;
      const saved = rail.getAttribute("style");
      const before = el.getBoundingClientRect();
      rail.style.display = "flex";
      rail.style.position = "fixed";
      rail.style.left = (before.right - 30) + "px";
      rail.style.right = "auto";
      rail.style.top = before.top + "px";
      rail.style.bottom = "auto";
      document.dispatchEvent(new Event("scroll"));
      return { saved, x: before.right - 15, y: before.top + before.height / 2 };
    });
    await settle();
    const overlapBox = (await toolbar.boundingBox())!;
    expect(Math.abs(overlapBox.x + overlapBox.width / 2 - layout.width / 2)).toBeLessThanOrEqual(2);
    expect(await toolbar.evaluate((el, point) => {
      const hit = document.elementFromPoint(point.x, point.y);
      const rail = document.querySelector<HTMLElement>(".rail")!;
      const r = rail.getBoundingClientRect();
      const isOverlap = point.x >= r.left && point.x <= r.right && point.y >= r.top && point.y <= r.bottom;
      if (point.saved === null) rail.removeAttribute("style");
      else rail.setAttribute("style", point.saved);
      return Boolean(isOverlap && hit && el.contains(hit));
    }, overlap)).toBe(true);

    const indent = toolbar.getByRole("button", { name: "Indent", exact: true });
    expect(await indent.evaluate((el) => {
      return ["pointerdown", "mousedown"].map((type) => {
        const event = type === "pointerdown"
          ? new PointerEvent(type, { bubbles: true, cancelable: true })
          : new MouseEvent(type, { bubbles: true, cancelable: true });
        el.dispatchEvent(event);
        return event.defaultPrevented;
      });
    })).toEqual([true, true]);
    await indent.tap();
    await expect(editor.locator('.note-line.bullet[data-level="1"]')).toHaveCount(1);
    await expect(editor.locator('.note-line.bullet[data-level="2"]')).toHaveCount(0);
    await expect(editor).toBeFocused();
    await toolbar.getByRole("button", { name: "Outdent", exact: true }).tap();
    await expect(editor.locator('.note-line.bullet[data-level="0"]')).toHaveCount(1);
    await expect(editor).toBeFocused();
    await toolbar.getByRole("button", { name: "Bullet", exact: true }).tap();
    await expect(editor.locator(".note-line.plain")).toHaveCount(1);
    await expect(editor).toBeFocused();

    const assertRestored = async () => {
      await expect(page.locator(".rem-note-card .note-toolbar")).toHaveCSS("position", "static");
      await expect(toolbar).toHaveCount(1);
      await expect(page.locator(".note-toolbar-overlay, .note-toolbar-placeholder")).toHaveCount(0);
      expect(await toolbar.evaluate((el) => ({
        style: el.getAttribute("style"),
        next: el.nextElementSibling?.id ?? null,
      }))).toEqual(originalPosition);
    };

    await keyboard(page, layout.height, 0);
    await assertRestored();

    await keyboard(page, visibleHeight, 0);
    await expect(toolbar).toHaveCSS("position", "fixed");
    await editor.blur();
    await assertRestored();

    // Navigating away while floating must not leave the overlay behind.
    await editor.focus();
    await keyboard(page, visibleHeight, 0);
    await expect(toolbar).toHaveCSS("position", "fixed");
    await page.locator('[data-action="tab"][data-tab="today"]').first().dispatchEvent("click");
    await expect(toolbar).toHaveCount(0);
    await expect(page.locator(".note-toolbar-overlay")).toHaveCount(0);
  });
}

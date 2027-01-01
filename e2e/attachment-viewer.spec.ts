import { expect, test, type Page } from "@playwright/test";
import { deflateSync } from "node:zlib";

test.use({ serviceWorkers: "block", hasTouch: true, colorScheme: "dark" });

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function png(color: [number, number, number]): Buffer {
  const width = 300, height = 400;
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * (width * 3 + 1) + 1 + x * 3;
      const light = (Math.floor(x / 30) + Math.floor(y / 30)) % 2 ? 30 : 0;
      raw[i] = Math.min(255, color[0] + light);
      raw[i + 1] = Math.min(255, color[1] + light);
      raw[i + 2] = Math.min(255, color[2] + light);
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
}

function pdf(): Buffer {
  const stream = "BT /F1 24 Tf 60 700 Td (Duo Hub attachment test) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(out));
    out += (i + 1) + " 0 obj\n" + obj + "\nendobj\n";
  });
  const xref = Buffer.byteLength(out);
  out += "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  for (const offset of offsets) out += String(offset).padStart(10, "0") + " 00000 n \n";
  out += "trailer\n<< /Size " + (objects.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  return Buffer.from(out);
}

async function setup(page: Page) {
  const writes: Record<string, any>[] = [];
  await page.route("**/api/notes/**", async (route) => {
    if (route.request().method() !== "PUT") {
      await route.fulfill({ json: { ok: true, note: null } });
      return;
    }
    const data = route.request().postDataJSON();
    writes.push(data);
    await route.fulfill({ json: { ok: true, note: { revision: writes.length, updatedAt: new Date().toISOString() } } });
  });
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
    (window as any).mockViewport = viewport;
    Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
    Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined });
  });
  await page.goto("/#/reminders");
  await page.waitForLoadState("networkidle");
  const input = page.locator("#work-note-photo-input");
  await expect(input).toBeAttached();
  await input.setInputFiles({ name: "one.png", mimeType: "image/png", buffer: png([180, 40, 50]) });
  await expect(page.locator(".rem-thumb")).toHaveCount(1);
  await page.locator("#work-note-file-input").setInputFiles([
    { name: "Training Plan.pdf", mimeType: "application/pdf", buffer: pdf() },
    { name: "two.png", mimeType: "image/png", buffer: png([30, 110, 180]) },
    { name: "checklist.txt", mimeType: "text/plain", buffer: Buffer.from("Check gear") },
    { name: "three.png", mimeType: "image/png", buffer: png([30, 150, 90]) },
  ]);
  await expect(page.locator(".rem-thumb")).toHaveCount(5);
  await expect.poll(() => writes.at(-1)?.photos?.length ?? 0).toBe(5);
  return writes;
}

async function swipe(page: Page, x1: number, y1: number, x2: number, y2: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x1, y: y1, id: 1 }] });
  for (let i = 1; i <= 6; i++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: x1 + (x2 - x1) * i / 6, y: y1 + (y2 - y1) * i / 6, id: 1 }],
    });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

async function center(page: Page) {
  const box = (await page.locator(".attachment-stage").boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function positions(page: Page) {
  return page.locator("#app [data-scroll]").evaluateAll((els) => els.map((e) => [e.getAttribute("data-scroll"), e.scrollTop]));
}

for (const layout of [
  { name: "folded", width: 390, height: 844 },
  { name: "unfolded", width: 1004, height: 714 },
]) {
  test.describe("attachment viewer: " + layout.name, () => {
    test.use({ viewport: { width: layout.width, height: layout.height } });

    test("opens photos, swipes between note images, and closes every way", async ({ page }) => {
      const writes = await setup(page);
      const writeCount = writes.length;
      const thumb = page.getByRole("button", { name: "Open Photo 2 of 3" });
      await thumb.scrollIntoViewIfNeeded();
      await expect(thumb.locator(".rem-thumb-expand")).toBeVisible();
      const before = await positions(page);
      await thumb.tap();

      const viewer = page.getByRole("dialog", { name: "Photo Viewer" });
      const counter = viewer.locator(".attachment-counter");
      await expect(viewer).toBeVisible();
      await expect(counter).toHaveText("2 of 3");
      await expect(viewer.getByRole("button", { name: "Close Photo Viewer" })).toBeFocused();
      await expect(page.locator("body")).toHaveClass(/attachment-scroll-locked/);
      await expect(page.locator("html")).toHaveClass(/attachment-scroll-locked/);
      expect(await viewer.evaluate((e) => e.scrollTop)).toBe(0);
      const box = (await viewer.boundingBox())!;
      expect(box.width).toBeGreaterThan(layout.width - 30);
      expect(box.height).toBeGreaterThan(layout.height - 30);
      await expect(page.locator(".attachment-overlay")).toHaveCSS("background-color", "rgb(5, 5, 7)");

      const c = await center(page);
      await swipe(page, c.x + 100, c.y, c.x - 100, c.y);
      await expect(counter).toHaveText("3 of 3");
      await expect(viewer.getByRole("button", { name: "Next Photo" })).toBeDisabled();
      await swipe(page, c.x + 100, c.y, c.x - 100, c.y);
      await expect(counter).toHaveText("3 of 3");
      await swipe(page, c.x - 100, c.y, c.x + 100, c.y);
      await expect(counter).toHaveText("2 of 3");
      await swipe(page, c.x - 100, c.y, c.x + 100, c.y);
      await expect(counter).toHaveText("1 of 3");

      const prevented = await page.locator("#app [data-scroll]").first().evaluate((el) => {
        const point = new Touch({ identifier: 1, target: el, clientX: 100, clientY: 200 });
        const event = new TouchEvent("touchmove", { bubbles: true, cancelable: true, touches: [point], changedTouches: [point] });
        el.dispatchEvent(event);
        return event.defaultPrevented;
      });
      expect(prevented).toBe(true);
      expect(await positions(page)).toEqual(before);

      await swipe(page, c.x, c.y - 80, c.x + 5, c.y + 120);
      await expect(viewer).toHaveCount(0);
      await expect(page.locator("body")).not.toHaveClass(/attachment-scroll-locked/);
      expect(await positions(page)).toEqual(before);

      await page.getByRole("button", { name: "Open Photo 2 of 3" }).click();
      await viewer.getByRole("button", { name: "Close Photo Viewer" }).click();
      await expect(viewer).toHaveCount(0);
      await expect(thumb).toBeFocused();

      await thumb.press("Enter");
      await expect(viewer).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(viewer).toHaveCount(0);
      expect(await positions(page)).toEqual(before);
      expect(writes.length).toBe(writeCount);

      await page.getByRole("button", { name: "Remove Photo" }).first().click();
      await expect(page.locator(".rem-thumb")).toHaveCount(4);
      await expect(viewer).toHaveCount(0);
      await expect.poll(() => writes.at(-1)?.photos?.length ?? 0).toBe(4);
    });

    test("supports pinch, double-tap zoom, and panning without closing", async ({ page }) => {
      await setup(page);
      await page.getByRole("button", { name: "Open Photo 1 of 3" }).click();
      const image = page.locator(".attachment-image");
      await expect.poll(() => image.evaluate((im: HTMLImageElement) => im.complete && im.naturalWidth > 0)).toBe(true);
      const zoom = () => image.evaluate((im) => Number((im as HTMLElement).dataset.zoom));
      const c = await center(page);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: c.x - 40, y: c.y, id: 1 }, { x: c.x + 40, y: c.y, id: 2 }],
      });
      for (let i = 1; i <= 5; i++) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: c.x - 40 - i * 16, y: c.y, id: 1 }, { x: c.x + 40 + i * 16, y: c.y, id: 2 }],
        });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
      await expect.poll(zoom).toBeGreaterThan(2);

      const before = await image.evaluate((im) => (im as HTMLElement).style.transform);
      await swipe(page, c.x, c.y - 60, c.x - 30, c.y + 100);
      await expect(page.getByRole("dialog", { name: "Photo Viewer" })).toBeVisible();
      await expect(page.locator(".attachment-counter")).toHaveText("1 of 3");
      expect(await image.evaluate((im) => (im as HTMLElement).style.transform)).not.toBe(before);

      await page.touchscreen.tap(c.x, c.y);
      await page.touchscreen.tap(c.x, c.y);
      await expect.poll(zoom).toBe(1);
      await page.waitForTimeout(400);
      await page.touchscreen.tap(c.x, c.y);
      await page.touchscreen.tap(c.x, c.y);
      await expect.poll(zoom).toBe(2.5);

      // Folding or unfolding keeps the same viewer open.
      await page.setViewportSize(layout.name === "folded" ? { width: 1004, height: 714 } : { width: 390, height: 844 });
      await expect(page.getByRole("dialog", { name: "Photo Viewer" })).toBeVisible();
      await expect(page.locator("body")).toHaveClass(/attachment-scroll-locked/);
      await page.getByRole("button", { name: "Close Photo Viewer" }).click();
      await expect(page.locator(".attachment-overlay")).toHaveCount(0);
    });

    test("opens PDF and other files, shares files, and falls back to downloads", async ({ page }) => {
      await setup(page);
      const pdfThumb = page.getByRole("button", { name: "Open File Training Plan.pdf" });
      await pdfThumb.scrollIntoViewIfNeeded();
      await pdfThumb.evaluate((el) => {
        const pane = el.closest<HTMLElement>("[data-scroll]");
        if (pane) pane.scrollTop = Math.max(0, pane.scrollTop - 5);
      });
      const before = await positions(page);
      await pdfThumb.evaluate((el: HTMLElement) => el.click());
      const sheet = page.getByRole("dialog", { name: "File Viewer" });
      await expect(sheet).toBeVisible();
      await expect(sheet.locator(".attachment-file-name")).toHaveText("Training Plan.pdf");
      await expect(sheet.locator(".attachment-file-meta")).toContainText("PDF Document");
      expect(await sheet.evaluate((e) => e.scrollTop)).toBe(0);
      const frame = sheet.locator("iframe.attachment-pdf");
      await expect(frame).toHaveAttribute("src", /^blob:/);
      const content = await frame.evaluate(async (f: HTMLIFrameElement) => {
        const blob = await (await fetch(f.src)).blob();
        return { type: blob.type, text: await blob.text() };
      });
      expect(content.type).toBe("application/pdf");
      expect(content.text).toContain("%PDF-1.4");

      const downloadPromise = page.waitForEvent("download");
      await sheet.locator(".attachment-file-actions").getByRole("button", { name: "Download File" }).click();
      expect((await downloadPromise).suggestedFilename()).toBe("Training Plan.pdf");
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0);
      expect(await positions(page)).toEqual(before);

      await page.getByRole("button", { name: "Open File checklist.txt" }).click();
      await expect(sheet.locator(".attachment-generic-icon")).toBeVisible();
      await expect(sheet.locator(".attachment-generic-name")).toHaveText("checklist.txt");
      await expect(sheet.locator(".attachment-generic-size")).toHaveText("10 B");
      await expect(sheet.locator("iframe")).toHaveCount(0);
      const second = page.waitForEvent("download");
      await sheet.locator(".attachment-file-actions").getByRole("button", { name: "Download File" }).click();
      expect((await second).suggestedFilename()).toBe("checklist.txt");
      await sheet.getByRole("button", { name: "Close File Viewer" }).click();

      await page.evaluate(() => {
        (window as any).sharedFiles = [];
        Object.defineProperty(navigator, "canShare", { configurable: true, value: (d: ShareData) => Boolean(d.files?.length) });
        Object.defineProperty(navigator, "share", {
          configurable: true,
          value: async (d: ShareData) => {
            const file = d.files![0]!;
            (window as any).sharedFiles.push({ name: file.name, type: file.type, size: file.size });
          },
        });
      });
      await page.getByRole("button", { name: "Open File checklist.txt" }).click();
      await sheet.locator(".attachment-file-actions").getByRole("button", { name: "Share or Save File" }).click();
      await sheet.getByRole("button", { name: "Close File Viewer" }).click();
      await page.getByRole("button", { name: "Open Photo 1 of 3" }).click();
      await page.getByRole("button", { name: "Share or Save", exact: true }).click();
      await expect.poll(() => page.evaluate(() => (window as any).sharedFiles.length)).toBe(2);
      const shared = await page.evaluate(() => (window as any).sharedFiles);
      expect(shared[0]).toEqual({ name: "checklist.txt", type: "text/plain", size: 10 });
      expect(shared[1]).toMatchObject({ name: "Photo-1.jpg", type: "image/jpeg" });
      expect(shared[1].size).toBeGreaterThan(0);
    });

    test("dismisses the keyboard toolbar and preserves note text and sync", async ({ page }) => {
      const writes = await setup(page);
      const editor = page.locator("#work-note-textarea");
      await editor.click();
      await page.keyboard.type("Saved note with attachments");
      await page.evaluate(() => {
        const v = (window as any).mockViewport;
        v.height = window.innerHeight - 300;
        v.dispatchEvent(new Event("resize"));
      });
      await expect(page.locator("body > .note-toolbar-overlay")).toHaveCount(1);
      await page.getByRole("button", { name: "Open Photo 1 of 3" }).evaluate((e: HTMLElement) => e.click());
      await expect(page.getByRole("dialog", { name: "Photo Viewer" })).toBeVisible();
      await page.evaluate(() => {
        const v = (window as any).mockViewport;
        v.height = window.innerHeight;
        v.dispatchEvent(new Event("resize"));
      });
      await expect(page.locator("body > .note-toolbar-overlay")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(editor).toContainText("Saved note with attachments");
      await expect.poll(() => writes.at(-1)?.body ?? "").toBe("- Saved note with attachments");
      expect(writes.at(-1)?.photos).toHaveLength(5);
      expect(writes.at(-1)?.photos[1].mimeType).toBe("application/pdf");

      await editor.click();
      await page.evaluate(() => {
        const v = (window as any).mockViewport;
        v.height = window.innerHeight - 300;
        v.dispatchEvent(new Event("resize"));
      });
      await expect(page.locator("body > .note-toolbar-overlay > .note-toolbar")).toBeVisible();
    });
  });
}

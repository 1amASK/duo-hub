import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { chromium, type Browser } from "@playwright/test";
import {
  attachmentFile, attachmentInfo, attachmentKind, clampPan, classifySwipe, fileMime,
  formatFileSize, noteImages, shareAttachment, withFileName, zoomAt, type Attachment,
} from "../src/attachment-data";
import { handleApiRequest, type D1Database, type D1PreparedStatement } from "../worker/index";
import { pushNoteToRemote, type LocalNote } from "../src/reminders-store";

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const pdf = withFileName("data:application/pdf;base64," + Buffer.from("%PDF-1.4 sample").toString("base64"), "Training Plan.pdf", "application/pdf");
const text = withFileName("data:text/plain;base64," + Buffer.from("hello").toString("base64"), "notes 日本語.txt", "text/plain");
const attachment = (id: string, dataUrl: string, mimeType = "image/jpeg"): Attachment => ({ id, dataUrl, mimeType });
const items: Attachment[] = [
  attachment("a", png),
  attachment("p", pdf),
  attachment("b", "data:image/svg+xml;charset=utf-8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="blue"/></svg>')),
  attachment("t", text),
  attachment("c", png),
];

describe("attachment data", () => {
  it("detects actual content types even when older syncs labeled files as JPEG", () => {
    expect(items.map(attachmentKind)).toEqual(["image", "pdf", "image", "file", "image"]);
    expect(noteImages(items).map((a) => a.id)).toEqual(["a", "b", "c"]);
  });

  it("round-trips file names and bytes", async () => {
    const info = attachmentInfo(items[3]!);
    expect(info).toMatchObject({ name: "notes 日本語.txt", mimeType: "text/plain", size: 5, kind: "file" });
    expect(await attachmentFile(items[3]!).text()).toBe("hello");
    expect(await attachmentFile(items[1]!).text()).toBe("%PDF-1.4 sample");
    expect(await attachmentFile(items[2]!).text()).toContain("<svg");
    expect(attachmentInfo(attachment("legacy", "data:application/pdf;base64,JVBERg==")).name).toBe("Document-1.pdf");
    expect(attachmentInfo(attachment("empty", "data:application/octet-stream;base64,")).size).toBe(0);
  });

  it("formats sizes and infers missing or unknown file types", () => {
    expect(formatFileSize(0)).toBe("0 B");
    expect(formatFileSize(1536)).toBe("1.5 KB");
    expect(formatFileSize(1048576)).toBe("1.0 MB");
    expect(formatFileSize(null)).toBe("Size unavailable");
    expect(fileMime({ name: "scan.PDF", type: "" })).toBe("application/pdf");
    expect(fileMime({ name: "archive.unknown", type: "" })).toBe("application/octet-stream");
    expect(() => attachmentFile(attachment("bad", "https://example.com/file"))).toThrow();
  });

  it("shares actual files, downloads when unsupported, and respects cancellation", async () => {
    const file = attachmentFile(items[3]!);
    const shared: ShareData[] = [];
    const downloaded: File[] = [];
    const download = (f: File) => { downloaded.push(f); };
    expect(await shareAttachment(file, download, { canShare: () => true, share: async (d) => { shared.push(d); } })).toBe("shared");
    expect(shared[0]?.files?.[0]).toBe(file);
    expect(await shareAttachment(file, download, {})).toBe("downloaded");
    expect(await shareAttachment(file, download, { canShare: () => false, share: async () => { throw new Error("unexpected"); } })).toBe("downloaded");
    expect(await shareAttachment(file, download, { share: async () => { throw new DOMException("cancel", "AbortError"); } })).toBe("cancelled");
    expect(downloaded).toHaveLength(2);
    expect(await shareAttachment(file, download, { share: async () => { throw new DOMException("denied", "NotAllowedError"); } })).toBe("downloaded");
    expect(downloaded).toHaveLength(3);
  });

  it("syncs file metadata and content through the existing D1 schema", async () => {
    const sqlite = new DatabaseSync(":memory:");
    sqlite.exec(readFileSync(new URL("../migrations/0001_reminders.sql", import.meta.url), "utf8"));
    class Statement implements D1PreparedStatement {
      values: unknown[] = [];
      constructor(readonly sql: string) {}
      bind(...values: unknown[]) { this.values = values; return this; }
      async first<T>() { return (sqlite.prepare(this.sql).get(...this.values as never[]) ?? null) as T | null; }
      async all<T>() { return { results: sqlite.prepare(this.sql).all(...this.values as never[]) as T[], success: true }; }
      async run() { sqlite.prepare(this.sql).run(...this.values as never[]); return { success: true }; }
    }
    const db = {
      prepare: (sql: string) => new Statement(sql),
      batch: async (stmts: Statement[]) => Promise.all(stmts.map((s) => s.run())),
    } as unknown as D1Database;
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
        handleApiRequest(new Request(new URL(String(input), "https://duo-hub.pages.dev"), init), { DB: db })) as typeof fetch;
      const note: LocalNote = {
        day: "2027-01-01", body: "Keep this note", revision: 0, updatedAt: "", syncedAt: null, dirty: true,
        photos: items.map((a, i) => ({ ...a, position: i, createdAt: "" })),
      };
      expect((await pushNoteToRemote(note)).synced).toBe(true);
      const response = await handleApiRequest(new Request("https://duo-hub.pages.dev/api/notes/2027-01-01"), { DB: db });
      const result = await response.json() as { note: { body: string; photos: Attachment[] } };
      expect(result.note.body).toBe("Keep this note");
      expect(result.note.photos.map((a) => a.dataUrl)).toEqual(items.map((a) => a.dataUrl));
      expect(result.note.photos.map((a) => a.mimeType)).toEqual(["image/jpeg", "application/pdf", "image/jpeg", "text/plain", "image/jpeg"]);
      expect(attachmentInfo(result.note.photos[1]!).name).toBe("Training Plan.pdf");
    } finally {
      globalThis.fetch = originalFetch;
      sqlite.close();
    }
  });
});

let browser: Browser;
let bundle: string;
beforeAll(async () => {
  const result = await build({
    stdin: {
      contents: 'export * from "./src/attachment-viewer";',
      resolveDir: resolve("."),
      loader: "ts",
    },
    bundle: true, write: false, format: "iife", globalName: "Viewer", platform: "browser",
  });
  bundle = result.outputFiles![0]!.text;
  browser = await chromium.launch();
}, 60000);
afterAll(async () => { await browser?.close(); });

async function component(width: number, height: number) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true });
  const page = await context.newPage();
  await page.setContent('<div id="app"><div class="content" data-scroll="main"><div id="work-note-textarea" contenteditable="true" tabindex="0">Note</div><div id="thumbs"></div></div></div>');
  await page.addStyleTag({ content: ':root{--safe-top:0px;--safe-right:0px;--safe-bottom:0px;--safe-left:0px;--font:system-ui}' + readFileSync(resolve("src/attachment-viewer.css"), "utf8") });
  await page.addScriptTag({ content: bundle });
  await page.evaluate((data) => {
    const v = (window as any).Viewer;
    document.getElementById("thumbs")!.innerHTML = data.map((a: Attachment) => '<div class="rem-thumb">' + v.attachmentThumbHtml(a, "2027-01-01", data) + "</div>").join("");
    document.addEventListener("click", (event) => {
      const target = (event.target as Element).closest<HTMLElement>('[data-action="note-open-attachment"]');
      if (target) v.openAttachmentViewer(data, target.dataset.photoId, "2027-01-01");
    });
  }, items);
  return { context, page };
}

for (const layout of [
  { name: "folded", width: 390, height: 844 },
  { name: "unfolded", width: 1004, height: 714 },
]) {
  describe("attachment viewer component: " + layout.name, () => {
    it("classifies swipes and keeps zoomed images within bounds", () => {
      expect(classifySwipe(-layout.width / 2, 5, 1, layout.width)).toBe("next");
      expect(classifySwipe(layout.width / 2, -5, 1, layout.width)).toBe("previous");
      expect(classifySwipe(5, 140, 1, layout.width)).toBe("close");
      expect(classifySwipe(5, -140, 1, layout.width)).toBeNull();
      expect(classifySwipe(10, 10, 1, layout.width)).toBeNull();
      expect(classifySwipe(5, 140, 2, layout.width)).toBeNull();
      const zoomed = zoomAt({ scale: 1, x: 0, y: 0 }, 2, 20, 10);
      expect(zoomed).toEqual({ scale: 2, x: -20, y: -10 });
      expect(clampPan({ scale: 2, x: 5000, y: -5000 }, {
        width: layout.width, height: layout.height, imageWidth: layout.width, imageHeight: layout.height,
      })).toEqual({ scale: 2, x: layout.width / 2, y: -layout.height / 2 });
    });

    it("opens an image, swipes within the note, and closes", async () => {
      const { context, page } = await component(layout.width, layout.height);
      try {
        await page.getByRole("button", { name: "Open Photo 1 of 3" }).click();
        expect(await page.locator(".attachment-counter").textContent()).toBe("1 of 3");
        expect(await page.locator("body").evaluate((b) => b.classList.contains("attachment-scroll-locked"))).toBe(true);
        await page.locator(".attachment-stage").evaluate((stage) => {
          for (const [type, x, y] of [["pointerdown", 300, 300], ["pointermove", 200, 302], ["pointerup", 100, 304]] as const) {
            stage.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: "touch", button: 0, clientX: x, clientY: y }));
          }
        });
        expect(await page.locator(".attachment-counter").textContent()).toBe("2 of 3");
        await page.getByRole("button", { name: "Previous Photo" }).click();
        expect(await page.locator(".attachment-counter").textContent()).toBe("1 of 3");
        await page.keyboard.press("Escape");
        expect(await page.getByRole("dialog").count()).toBe(0);
        expect(await page.locator("body").evaluate((b) => b.classList.contains("attachment-scroll-locked"))).toBe(false);
        expect(await page.locator("#app").evaluate((a) => (a as HTMLElement).inert)).toBe(false);
      } finally { await context.close(); }
    });

    it("opens PDF and generic file sheets without rendering other files inline", async () => {
      const { context, page } = await component(layout.width, layout.height);
      try {
        await page.getByRole("button", { name: "Open File Training Plan.pdf" }).click();
        expect(await page.locator(".attachment-file-name").textContent()).toBe("Training Plan.pdf");
        expect(await page.locator(".attachment-file-meta").textContent()).toContain("application/pdf");
        expect(await page.locator("iframe.attachment-pdf").getAttribute("src")).toMatch(/^blob:/);
        await page.getByRole("button", { name: "Close File Viewer" }).click();
        await page.getByRole("button", { name: "Open File notes 日本語.txt" }).click();
        expect(await page.locator(".attachment-generic-name").textContent()).toBe("notes 日本語.txt");
        expect(await page.locator(".attachment-generic-size").textContent()).toBe("5 B");
        expect(await page.locator("iframe").count()).toBe(0);
        await page.keyboard.press("Escape");
        expect(await page.evaluate(() => (window as any).Viewer.isAttachmentViewerOpen())).toBe(false);
      } finally { await context.close(); }
    });
  });
}

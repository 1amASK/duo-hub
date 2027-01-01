import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { glanceBullets, glanceDetailHtml, glanceListHtml } from "../src/glance";
import { parseSnapshot } from "../src/validate";
import type { Snapshot } from "../src/types";

const path = "sample-snapshot.json";

describe("detailed glance sheet", () => {
  it("uses exported short bullets and shows more detail than the card", () => {
    if (!existsSync(path)) throw new Error("export-glance snapshot missing");
    const parsed = parseSnapshot(JSON.parse(readFileSync(path, "utf8")));
    expect(parsed.issues).toEqual([]);
    const snapshot = parsed.snapshot as Snapshot;
    const items = snapshot.today.glanceItems ?? [];
    expect(items.length).toBeGreaterThan(1);
    expect(glanceBullets(snapshot)).toEqual(items.map((item) => item.short));
    const card = glanceListHtml(snapshot);
    const sheet = glanceDetailHtml(snapshot);
    expect(sheet.length).toBeGreaterThan(card.length);
    expect(sheet).toContain("Open Workout");
    expect(sheet).toContain("Segments");
    expect(sheet).toContain("Open Schedule");
    expect(sheet).toContain("Open Money");
    expect(sheet).not.toMatch(/\b\d{4}\b/);
    for (const item of items) expect(card).toContain(item.short.replace(/&/g, "&amp;"));
  });
});

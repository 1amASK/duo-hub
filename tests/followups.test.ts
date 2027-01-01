import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import {
  editorLines,
  enterLine,
  indentLine,
  outdentLine,
  noteBodyHtml,
  parseNote,
  serializeNote,
  toggleBulletLine,
} from "../src/note-bullets";
import { buildPhases, segmentSpec } from "../src/segment-timer";
import { parseSnapshot } from "../src/validate";
import type { Snapshot } from "../src/types";


function budgetCategoryRows(snapshot: Snapshot, id: string) {
  const line = snapshot.money.lines.find((l) => (l.id ?? l.name) === id || l.name === id) ?? null;
  const names = new Set([id, line?.name ?? id, line?.id ?? id]);
  const rows: { amount: number; date: string }[] = [];
  for (const tx of snapshot.money.transactions) {
    if (!tx.date.startsWith(snapshot.money.month)) continue;
    if (tx.budgetAllocations && tx.budgetAllocations.length > 0) {
      if (tx.budgetAllocations.some((a) => names.has(a.budgetCategoryId))) {
        const part = tx.budgetAllocations.filter((a) => names.has(a.budgetCategoryId)).reduce((sum, a) => sum + a.amount, 0);
        rows.push({ amount: -part, date: tx.date });
      }
      continue;
    }
    if (tx.budgetCategoryId && names.has(tx.budgetCategoryId)) rows.push({ amount: tx.amount, date: tx.date });
  }
  return rows;
}

describe("Work Notes bullets", () => {
  it("starts a new or empty note with one bullet", () => {
    expect(editorLines("")).toEqual([{ bullet: true, level: 0, text: "" }]);
  });

  it("round-trips markdown bullets with two-space indents", () => {
    const body = "- Top\n  - Nested\n    - Deep\nPlain line";
    const lines = parseNote(body);
    expect(lines.map((l) => [l.bullet, l.level, l.text])).toEqual([
      [true, 0, "Top"], [true, 1, "Nested"], [true, 2, "Deep"], [false, 0, "Plain line"],
    ]);
    expect(serializeNote(lines)).toBe(body);
  });

  it("Return adds a bullet at the same level, and an empty bullet outdents or leaves the list", () => {
    let r = enterLine([{ bullet: true, level: 1, text: "Item" }], 0, 4);
    expect(r.lines).toHaveLength(2);
    expect(r.lines[1]).toEqual({ bullet: true, level: 1, text: "" });
    r = enterLine(r.lines, 1, 0);
    expect(r.lines[1]).toEqual({ bullet: true, level: 0, text: "" });
    r = enterLine(r.lines, 1, 0);
    expect(r.lines[1]).toEqual({ bullet: false, level: 0, text: "" });
  });

  it("indents up to three levels and not deeper than the previous bullet plus one", () => {
    let lines = parseNote("- One\n- Two");
    let r = indentLine(lines, 1, 0);
    expect(r.lines[1].level).toBe(1);
    r = indentLine(r.lines, 1, 0);
    expect(r.lines[1].level).toBe(2);
    r = indentLine(r.lines, 1, 0);
    expect(r.lines[1].level).toBe(2);
    r = indentLine(lines, 0, 0);
    expect(r.lines[0].level).toBe(1);
    r = outdentLine(parseNote("    - Deep"), 0, 0);
    expect(r.lines[0].level).toBe(1);
    r = outdentLine(r.lines, 0, 0);
    r = outdentLine(r.lines, 0, 0);
    expect(r.lines[0].bullet).toBe(false);
  });

  it("toggles a bullet off for plain text", () => {
    const r = toggleBulletLine(parseNote("- Item"), 0, 0);
    expect(serializeNote(r.lines)).toBe("Item");
    expect(serializeNote(toggleBulletLine(r.lines, 0, 0).lines)).toBe("- Item");
  });

  it("renders nested bullets and escapes text", () => {
    const html = noteBodyHtml("- A\n  - B\n    - <C>\nplain");
    expect(html).toContain("lvl-0");
    expect(html).toContain("lvl-1");
    expect(html).toContain("lvl-2");
    expect(html).toContain("&lt;C&gt;");
    expect(html).toContain('<div class="note-plain">plain</div>');
  });
});

describe("segment timers", () => {
  it("builds work and rest phases and skips rest after the last round", () => {
    const spec = segmentSpec({ name: "Bounce", intervals: { work: 60, rest: 30, rounds: 3 } });
    expect(spec?.intervals?.rounds).toBe(3);
    expect(buildPhases(spec!).map((p) => p.phase + p.round + ":" + p.seconds)).toEqual([
      "work1:60", "rest1:30", "work2:60", "rest2:30", "work3:60",
    ]);
    const single = segmentSpec({ name: "Plank", durationSeconds: 30 });
    expect(buildPhases(single!)).toEqual([{ phase: "work", round: 1, seconds: 30 }]);
    expect(segmentSpec({ name: "Push-ups" })).toBeNull();
  });
});

describe("budget category sheets", () => {
  const path = "sample-snapshot.json";
  it("shows at least one transaction for every budget category with spending, and totals match within $0.01", () => {
    if (!existsSync(path)) throw new Error("export-test snapshot missing");
    const parsed = parseSnapshot(JSON.parse(readFileSync(path, "utf8")));
    expect(parsed.issues).toEqual([]);
    const snapshot = parsed.snapshot as Snapshot;
    const checked = snapshot.money.lines.filter((l) => l.spent > 0);
    expect(checked.length).toBeGreaterThan(0);
    for (const line of checked) {
      const rows = budgetCategoryRows(snapshot, line.id ?? line.name);
      const total = rows.reduce((sum, r) => sum + -r.amount, 0);
      expect(rows.length, line.name + " rows").toBeGreaterThanOrEqual(1);
      expect(Math.abs(total - line.spent), line.name + " total " + total.toFixed(2) + " vs spent " + line.spent).toBeLessThanOrEqual(0.01);
      for (const r of rows) expect(r.date.startsWith(snapshot.money.month)).toBe(true);
    }
  });
});

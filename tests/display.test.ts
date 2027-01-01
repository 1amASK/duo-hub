import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  budgetStatusText,
  budgetTone,
  exerciseRestLabel,
  formatChallenge,
  prescriptionLines,
  restChipText,
  scheduleLongDetail,
  scheduleShortTitle,
  supersetMeta,
  tspDisplayName,
} from "../src/display";
import type { Exercise } from "../src/types";

const row: Exercise = {
  name: "Sample seated row",
  image: null,
  lines: ["Sets: 3 · Reps: 10 · Weight: 25 lb each", "Rest: 40 sec after each round"],
  alt: null,
  rest: "40 sec after each round",
  alternatives: [],
};

describe("budget status tone", () => {
  it("is green under target, orange between target and cap, and red over the cap", () => {
    expect(budgetTone(148.2, 920, 1100)).toBe("");
    expect(budgetTone(920, 920, 1100)).toBe("");
    expect(budgetTone(980, 920, 1100)).toBe("watch");
    expect(budgetTone(1100, 920, 1100)).toBe("watch");
    expect(budgetTone(1100.01, 920, 1100)).toBe("over");
    expect(budgetStatusText(1200, 920, 1100)).toContain("Over the cap");
  });

  it("paints the budget status dot with the same color as the status text", () => {
    const css = readFileSync(resolve("src/styles.css"), "utf8");
    expect(css).toMatch(/\.status \.dot\s*\{\s*background:\s*currentColor;/);
    expect(css).toMatch(/\.status\.watch\s*\{\s*color:\s*var\(--orange\);/);
    expect(css).toMatch(/\.status\.over\s*\{\s*color:\s*var\(--red\);/);
  });
});

describe("schedule titles", () => {
  it("uses an explicit short title and keeps the long detail", () => {
    expect(scheduleShortTitle({ title: "Breakfast", label: "Breakfast · sample meal" })).toBe("Breakfast");
    expect(scheduleLongDetail({ title: "Breakfast", label: "Breakfast", detail: "Sample oatmeal, fruit, and coffee." })).toBe(
      "Sample oatmeal, fruit, and coffee.",
    );
  });

  it("derives a short title when title is missing and puts the full text in detail", () => {
    expect(scheduleShortTitle({ label: "Sample payday check · review sample balances" })).toBe("Sample payday check");
    expect(scheduleLongDetail({ label: "Sample payday check · review sample balances" })).toBe(
      "Sample payday check · review sample balances",
    );
    expect(scheduleShortTitle({ label: "Study: Sample SQL notes for the long review block" })).toBe("Study");
    expect(scheduleShortTitle({ label: "A very long schedule title that should ellipsize" }).endsWith("…")).toBe(true);
  });
});

describe("retirement label", () => {
  it("uses the snapshot tsp name or label", () => {
    expect(tspDisplayName({ balance: 1, asOf: "Feb 26", name: "Sample TSP" })).toBe("Sample TSP");
    expect(tspDisplayName({ balance: 1, asOf: "Feb 26", label: "Sample retirement fund" })).toBe("Sample retirement fund");
  });

  it("falls back to TSP when name and label are missing", () => {
    expect(tspDisplayName({ balance: 1, asOf: "Feb 26" })).toBe("TSP");
    expect(tspDisplayName(undefined)).toBe("TSP");
  });
});

describe("exercise rest", () => {
  it("keeps rest out of the prescription lines and shows it once as a chip", () => {
    expect(prescriptionLines(row)).toEqual(["Sets: 3 · Reps: 10 · Weight: 25 lb each"]);
    expect(exerciseRestLabel(row)).toBe("40 sec after each round");
    expect(restChipText(row)).toBe("Rest: 40 sec after each round");
    expect(prescriptionLines(row).some((line) => /rest/i.test(line))).toBe(false);
  });

  it("strips rest from a combined prescription line", () => {
    const combined: Exercise = {
      ...row,
      lines: ["Sets: 3 · Reps: 8 · Rest: 30 sec"],
      rest: "30 sec",
    };
    expect(prescriptionLines(combined)).toEqual(["Sets: 3 · Reps: 8"]);
    expect(restChipText(combined)).toBe("Rest: 30 sec");
  });
});

describe("superset rest header", () => {
  it("shows rest only when restSec is greater than 0", () => {
    expect(supersetMeta(3, 40)).toBe("Rounds: 3 · Rest: 40 sec");
    expect(supersetMeta(3, 0)).toBe("Rounds: 3");
    expect(supersetMeta(3, null)).toBe("Rounds: 3");
    expect(supersetMeta(3, undefined)).toBe("Rounds: 3");
  });
});

describe("coursera challenge dates", () => {
  it("marks a due date before the snapshot date as overdue and keeps later dates off due today", () => {
    expect(formatChallenge({ title: "Practice quiz", due: "2027-03-16" }, "2027-03-18")).toBe("Practice quiz · Overdue March 16");
    expect(formatChallenge({ title: "Optional lab", due: "2027-03-18" }, "2027-03-18")).toBe("Optional lab · due today");
    expect(formatChallenge({ title: "Sample reading", due: "2027-03-24" }, "2027-03-18")).toBe("Sample reading · due March 24");
    expect(formatChallenge({ title: "Old quiz due today" }, "2027-03-18")).toBe("Old quiz");
    expect(formatChallenge({ title: "Practice quiz", due: "Mar 16" }, "2027-03-18")).toBe("Practice quiz · Overdue March 16");
  });
});

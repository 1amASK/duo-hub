import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { groupUpcoming, historyWindow, monthTicks, recentTransactions } from "../src/money";
import { parseSnapshot } from "../src/validate";
import type { Transaction } from "../src/types";

const sample = parseSnapshot(JSON.parse(readFileSync(resolve("sample-snapshot.json"), "utf8"))).snapshot;

describe("net worth history window", () => {
  it("plots the sample history on a 90-day axis with month ticks", () => {
    expect(sample).not.toBeNull();
    if (!sample) return;
    const window = historyWindow(sample.money.history, sample.today.date);
    expect(window).not.toBeNull();
    expect(window?.start).toBe("2026-12-18");
    expect(window?.end).toBe("2027-03-17");
    expect(window?.historySince).toBeNull();
    expect(monthTicks(window!.start, window!.end).map((tick) => tick.label)).toEqual(["Dec", "Jan", "Feb", "Mar"]);
  });

  it("labels a short history on the 90-day axis", () => {
    const window = historyWindow(
      [
        { date: "2027-03-14", value: 15213.75 },
        { date: "2027-03-17", value: 15300.15 },
      ],
      "2027-03-18",
    );
    expect(window?.start).toBe("2026-12-18");
    expect(window?.historySince).toBe("2027-03-14");
    expect(window?.points).toHaveLength(2);
  });
});

describe("transactions cap", () => {
  it("keeps only the 100 most recent transactions", () => {
    const items: Transaction[] = Array.from({ length: 120 }, (_, index) => ({
      date: `2027-03-${String((index % 28) + 1).padStart(2, "0")}`,
      merchant: `Sample merchant ${index}`,
      category: "Other",
      accountLast4: "0001",
      amount: -1,
      pending: false,
    }));
    const recent = recentTransactions(items);
    expect(recent).toHaveLength(100);
    expect(recent[0]?.date >= recent[recent.length - 1]!.date).toBe(true);
  });
});

describe("upcoming bills", () => {
  it("groups sample bills into the next 7 days, this month, and later", () => {
    expect(sample).not.toBeNull();
    if (!sample) return;
    const groups = groupUpcoming(sample.money, sample.today.date);
    expect(groups.monthlyTotal).toBe(486);
    expect(groups.next7.map((item) => item.name)).toEqual(["Sample card", "Sample auto loan"]);
    expect(groups.thisMonth.map((item) => item.name)).toEqual(["Sample insurance", "Sample phone", "Sample storage"]);
    expect(groups.later.map((item) => item.name)).toEqual(["Sample internet"]);
    expect(groups.thisMonth.some((item) => item.estimated)).toBe(true);
    expect(groups.later[0]?.estimated).toBe(true);
  });
});

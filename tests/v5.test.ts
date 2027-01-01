import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { moneyInsights } from "../src/analysis";
import { billDueStatus, formatReadableDate, historyWindow, upcomingItems } from "../src/money";
import { parseSnapshotJson } from "../src/validate";

const sampleRaw = readFileSync(resolve("sample-snapshot.json"), "utf8");

describe("v5 schema & parsing", () => {
  it("parses detailSections, restSeconds, and estimated history flags from sample snapshot", () => {
    const { snapshot, issues } = parseSnapshotJson(sampleRaw);
    expect(issues).toEqual([]);
    expect(snapshot).not.toBeNull();
    const withSections = snapshot!.schedule.days.flatMap((d) => d.blocks).filter((b) => b.detailSections);
    expect(withSections.length).toBeGreaterThan(0);
    expect(withSections[0].detailSections?.steps?.length).toBeGreaterThan(0);
    const withRest = snapshot!.today.workout.supersets.flatMap((s) => s.exercises).filter((e) => (e.restSeconds ?? 0) > 0);
    expect(withRest.length).toBeGreaterThan(0);
    expect(snapshot!.money.history.some((p) => p.estimated === true)).toBe(true);
    expect(snapshot!.money.history.some((p) => p.estimated === false)).toBe(true);
  });

  it("supports 30d and 90d historyWindow spans", () => {
    const { snapshot } = parseSnapshotJson(sampleRaw);
    const w30 = historyWindow(snapshot!.money.history, snapshot!.today.date, 30);
    const w90 = historyWindow(snapshot!.money.history, snapshot!.today.date, 90);
    expect(w30).not.toBeNull();
    expect(w90).not.toBeNull();
    expect(w30!.points.length).toBeLessThanOrEqual(30);
    expect(w90!.points.length).toBeGreaterThanOrEqual(w30!.points.length);
  });

  it("classifies bill due statuses and rolls forward already-posted bills instead of marking overdue", () => {
    expect(billDueStatus("2027-03-17", "2027-03-18")).toBe("overdue");
    expect(billDueStatus("2027-03-18", "2027-03-18")).toBe("today");
    expect(billDueStatus("2027-03-19", "2027-03-18")).toBe("tomorrow");
    expect(billDueStatus("2027-03-25", "2027-03-18")).toBe("upcoming");

    const { snapshot } = parseSnapshotJson(sampleRaw);
    const money = structuredClone(snapshot!.money);
    money.bills = [{ name: "Sample Fiber", amount: 65, due: "2027-03-16", cadence: "monthly" }];
    money.transactions = [{ date: "2027-03-16", merchant: "Sample Fiber Internet", category: "Utilities", accountLast4: "0001", amount: -65, pending: false }];
    const items = upcomingItems(money, "2027-03-18");
    const fiber = items.find((i) => i.name === "Sample Fiber");
    expect(fiber?.due).toBe("2027-04-16");
    expect(billDueStatus(fiber?.due, "2027-03-18")).toBe("upcoming");
  });

  it("formats dates readably in moneyInsights without ISO YYYY-MM-DD strings", () => {
    expect(formatReadableDate("2026-12-29")).toBe("Dec 29");
    const { snapshot } = parseSnapshotJson(sampleRaw);
    const insights = moneyInsights(snapshot!);
    for (const item of insights) {
      expect(item.text).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
    }
  });
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isPurchaseCharge, moneyInsights } from "../src/analysis";
import { parseSnapshot } from "../src/validate";

const sample = parseSnapshot(JSON.parse(readFileSync(resolve("sample-snapshot.json"), "utf8"))).snapshot;

describe("money analysis", () => {
  it("builds plain-language insights from the fake sample snapshot", () => {
    expect(sample).not.toBeNull();
    if (!sample) return;
    const insights = moneyInsights(sample);
    expect(insights.length).toBeGreaterThanOrEqual(3);
    expect(insights.length).toBeLessThanOrEqual(5);
    expect(insights.some((item) => item.id === "pace" && item.text.includes("$148.20"))).toBe(true);
    expect(insights.some((item) => item.id === "categories" && item.text.includes("Sample groceries"))).toBe(true);
    expect(insights.some((item) => item.id === "netWorth" && /90 days/.test(item.text) && /30 days/.test(item.text))).toBe(true);
    expect(insights.some((item) => item.id === "netWorth" && /since 2026-12-18|since Dec 28/.test(item.text))).toBe(false);
    expect(insights.some((item) => item.id === "upcoming" && item.text.includes("See Upcoming") && item.text.includes("Sample auto loan"))).toBe(true);
    expect(insights.some((item) => item.id === "charge" && item.text.includes("Sample Utility"))).toBe(true);
    expect(insights.some((item) => item.id === "charge" && /transfer|payment/i.test(item.text))).toBe(false);
    expect(insights.every((item) => !item.text.includes("invent"))).toBe(true);
  });

  it("skips insights whose source data is missing", () => {
    expect(sample).not.toBeNull();
    if (!sample) return;
    const thin = {
      ...sample,
      money: {
        ...sample.money,
        lines: [],
        history: [],
        bills: [],
        transactions: [],
        netWorth: undefined,
        tsp: undefined,
      },
    };
    const insights = moneyInsights(thin);
    expect(insights.map((item) => item.id)).toEqual(["pace"]);
  });

  it("uses a 90-day and 30-day net-worth change, and names the first date when history is short", () => {
    expect(sample).not.toBeNull();
    if (!sample) return;
    const full = moneyInsights(sample).find((item) => item.id === "netWorth");
    expect(full?.text).toContain("up $377.60 over 90 days");
    expect(full?.text).toContain("over the last 30 days");
    expect(full?.text).toContain("The trend is up");
    expect(full?.text).not.toContain("History starts");

    const short = {
      ...sample,
      money: {
        ...sample.money,
        history: [
          { date: "2027-03-14", value: 15213.75 },
          { date: "2027-03-17", value: 15300.15 },
        ],
      },
    };
    const insight = moneyInsights(short).find((item) => item.id === "netWorth");
    expect(insight?.text).toContain("History starts 2027-03-14");
    expect(insight?.text).toContain("since then");
  });

  it("treats the 1st as a fresh month and reports last month's close", () => {
    expect(sample).not.toBeNull();
    if (!sample) return;
    const rolled = {
      ...sample,
      today: { ...sample.today, date: "2027-04-01" },
      money: {
        ...sample.money,
        month: "2027-03",
        spent: 870,
        dayOfMonth: 31,
        daysInMonth: 31,
      },
    };
    const insights = moneyInsights(rolled);
    const pace = insights.find((item) => item.id === "pace");
    expect(pace?.text).toContain("April is a fresh start");
    expect(pace?.text).toContain("$920 of the $920 target is left");
    expect(pace?.text).toMatch(/about \$30\.67 a day for 30 days/);
    expect(pace?.text).toContain("March closed at $870");
    expect(pace?.text).toContain("under the $920 target");
    expect(insights.find((item) => item.id === "categories")?.text).toBe("April spending has not started yet.");
    expect(insights.some((item) => item.id === "charge")).toBe(false);
  });

  it("uses the largest purchase and skips transfers and payments", () => {
    expect(sample).not.toBeNull();
    if (!sample) return;
    expect(isPurchaseCharge({ date: "2027-03-16", merchant: "Sample Market", category: "Groceries", accountLast4: "0001", amount: -32.18, pending: false })).toBe(true);
    expect(isPurchaseCharge({ date: "2027-03-16", merchant: "Sample transfer to savings", category: "Transfer", accountLast4: "0001", amount: -500, pending: false })).toBe(false);
    expect(isPurchaseCharge({ date: "2027-03-15", merchant: "Sample card payment", category: "Payment", accountLast4: "0001", amount: -200, pending: false })).toBe(false);
    expect(isPurchaseCharge({ date: "2027-03-16", merchant: "Sample Payroll", category: "Income", accountLast4: "0001", amount: 1240, pending: false })).toBe(false);

    const insights = moneyInsights(sample);
    const charge = insights.find((item) => item.id === "charge");
    expect(charge?.text).toContain("Sample Utility");
    expect(charge?.text).toContain("$42.10");
    expect(charge?.text).not.toContain("Sample transfer to savings");
    expect(charge?.text).not.toContain("Sample card payment");
  });
});

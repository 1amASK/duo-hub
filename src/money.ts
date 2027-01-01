import { addIsoDays, isoDayDiff } from "./time";
import type { Cadence, MoneySection, NetWorthPoint, Transaction } from "./types";

export const HISTORY_DAYS = 90;
export const TRANSACTION_CAP = 100;

export interface HistoryWindow {
  start: string;
  end: string;
  points: NetWorthPoint[];
  historySince: string | null;
}

export interface UpcomingItem {
  name: string;
  amount: number;
  cadence?: Cadence;
  due?: string;
  estimated: boolean;
  approx: boolean;
}

export interface UpcomingGroups {
  next7: UpcomingItem[];
  thisMonth: UpcomingItem[];
  later: UpcomingItem[];
  monthlyTotal: number;
}

export function recentTransactions(items: Transaction[]): Transaction[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => right.item.date.localeCompare(left.item.date) || left.index - right.index)
    .slice(0, TRANSACTION_CAP)
    .map(({ item }) => item);
}

export function historyWindow(history: NetWorthPoint[], fallbackEnd: string): HistoryWindow | null {
  const points = [...history].filter((point) => point.date && Number.isFinite(point.value)).sort((a, b) => a.date.localeCompare(b.date));
  if (points.length === 0) return null;
  const end = points[points.length - 1]?.date ?? fallbackEnd;
  const start = addIsoDays(end, -(HISTORY_DAYS - 1));
  const visible = points.filter((point) => point.date >= start && point.date <= end);
  if (visible.length === 0) return null;
  const first = visible[0];
  return {
    start,
    end,
    points: visible,
    historySince: first && first.date > start ? first.date : null,
  };
}

export function historyX(date: string, start: string, end: string): number {
  const span = Math.max(isoDayDiff(start, end), 1);
  return (isoDayDiff(start, date) / span) * 100;
}

export function monthTicks(start: string, end: string): { date: string; label: string; x: number }[] {
  const ticks: { date: string; label: string; x: number }[] = [];
  let year = Number(start.slice(0, 4));
  let month = Number(start.slice(5, 7));
  let cursor = `${start.slice(0, 7)}-01`;
  if (cursor < start) {
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    cursor = `${year}-${String(month).padStart(2, "0")}-01`;
  }
  if (start.slice(8) !== "01") {
    const startMonth = Number(start.slice(5, 7));
    const startYear = Number(start.slice(0, 4));
    const label = new Date(Date.UTC(startYear, startMonth - 1, 1)).toLocaleString("en-US", { month: "short", timeZone: "UTC" });
    ticks.push({ date: start, label, x: 0 });
  }
  while (cursor <= end) {
    const label = new Date(Date.UTC(year, month - 1, 1)).toLocaleString("en-US", { month: "short", timeZone: "UTC" });
    ticks.push({ date: cursor, label, x: historyX(cursor, start, end) });
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    cursor = `${year}-${String(month).padStart(2, "0")}-01`;
  }
  return ticks;
}

function monthlyAmount(amount: number, cadence: Cadence | undefined): number {
  switch (cadence) {
    case "weekly":
      return (amount * 52) / 12;
    case "yearly":
      return amount / 12;
    case "monthly":
    case undefined:
      return amount;
    default: {
      const exhaustive: never = cadence;
      return exhaustive;
    }
  }
}

export function upcomingItems(money: MoneySection): UpcomingItem[] {
  const bills = money.bills.map((bill) => ({
    name: bill.name,
    amount: bill.amount,
    cadence: bill.cadence,
    due: bill.due,
    estimated: bill.estimated === true,
    approx: false,
  }));
  const seen = new Set(bills.map((bill) => bill.name.toLowerCase()));
  const extras: UpcomingItem[] = money.recurring
    .filter((item) => !seen.has(item.name.toLowerCase()))
    .map((item) => ({
      name: item.name,
      amount: item.amount,
      cadence: item.cadence,
      estimated: false,
      approx: item.approx === true,
    }));
  return [...bills, ...extras].sort((left, right) => (left.due ?? "9999").localeCompare(right.due ?? "9999") || left.name.localeCompare(right.name));
}

export function groupUpcoming(money: MoneySection, today: string): UpcomingGroups {
  const items = upcomingItems(money);
  const weekEnd = addIsoDays(today, 6);
  const month = today.slice(0, 7);
  const next7: UpcomingItem[] = [];
  const thisMonth: UpcomingItem[] = [];
  const later: UpcomingItem[] = [];
  for (const item of items) {
    if (!item.due || item.due > weekEnd) {
      if (item.due && item.due.slice(0, 7) === month) thisMonth.push(item);
      else later.push(item);
    } else {
      next7.push(item);
    }
  }
  const monthlyTotal =
    money.recurringMonthly ??
    money.recurring.reduce((sum, item) => sum + monthlyAmount(item.amount, item.cadence), 0);
  return { next7, thisMonth, later, monthlyTotal };
}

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

export type BillDueStatus = "overdue" | "today" | "tomorrow" | "upcoming";

export function formatReadableDate(iso: string, includeYear = false): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

export function recentTransactions(items: Transaction[]): Transaction[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((left, right) => right.item.date.localeCompare(left.item.date) || left.index - right.index)
    .slice(0, TRANSACTION_CAP)
    .map(({ item }) => item);
}

export function historyWindow(history: NetWorthPoint[], fallbackEnd: string, days: number = HISTORY_DAYS): HistoryWindow | null {
  const points = [...history].filter((point) => point.date && Number.isFinite(point.value)).sort((a, b) => a.date.localeCompare(b.date));
  if (points.length === 0) return null;
  const end = points[points.length - 1]?.date ?? fallbackEnd;
  const start = addIsoDays(end, -(Math.max(days, 2) - 1));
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

function rollForwardCadence(iso: string, cadence: Cadence | undefined): string {
  if (cadence === "weekly") return addIsoDays(iso, 7);
  if (cadence === "yearly") {
    const y = Number(iso.slice(0, 4)) + 1;
    return `${y}${iso.slice(4)}`;
  }
  let y = Number(iso.slice(0, 4));
  let m = Number(iso.slice(5, 7)) + 1;
  const d = Number(iso.slice(8, 10));
  if (m > 12) {
    m = 1;
    y += 1;
  }
  const maxDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(Math.min(d, maxDay)).padStart(2, "0")}`;
}

function isBillAlreadyPosted(name: string, due: string, transactions: Transaction[]): boolean {
  const tokens = name.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((t) => t.length >= 3);
  if (tokens.length === 0) return false;
  const windowStart = addIsoDays(due, -6);
  const windowEnd = addIsoDays(due, 6);
  return transactions.some((tx) => {
    if (tx.date < windowStart || tx.date > windowEnd) return false;
    const hay = `${tx.merchant} ${tx.category}`.toLowerCase();
    return tokens.some((tok) => hay.includes(tok));
  });
}

export function billDueStatus(due: string | undefined, today: string): BillDueStatus {
  if (!due) return "upcoming";
  const diff = isoDayDiff(today, due);
  if (diff < 0) return "overdue";
  if (diff === 0) return "today";
  if (diff === 1) return "tomorrow";
  return "upcoming";
}

export function upcomingItems(money: MoneySection, today?: string): UpcomingItem[] {
  const bills = money.bills.map((bill) => {
    let due = bill.due;
    if (today && due && due < today && isBillAlreadyPosted(bill.name, due, money.transactions)) {
      due = rollForwardCadence(due, bill.cadence);
    }
    return {
      name: bill.name,
      amount: bill.amount,
      cadence: bill.cadence,
      due,
      estimated: bill.estimated === true,
      approx: false,
    };
  });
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
  const items = upcomingItems(money, today);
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

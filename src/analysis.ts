import { formatAccountBalance, formatMoneyExact } from "./format";
import { formatReadableDate, groupUpcoming, historyWindow } from "./money";
import { addIsoDays } from "./time";
import type { Snapshot, Transaction } from "./types";

export interface MoneyInsight {
  id: "pace" | "categories" | "netWorth" | "upcoming" | "charge";
  text: string;
}

export interface BudgetPaceFacts {
  currentMonth: string;
  day: number;
  daysInMonth: number;
  daysLeft: number;
  spent: number;
  remainingTarget: number;
  remainingCap: number;
  dailyAllowance: number;
  freshStart: boolean;
  lastMonthLine: string | null;
}

function monthName(month: string): string {
  const [year, mon] = month.split("-").map(Number);
  if (!year || !mon) return month;
  return new Date(Date.UTC(year, mon - 1, 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
}

function signedMoney(amount: number): string {
  return formatMoneyExact(Math.abs(amount));
}

function previousMonth(month: string): string {
  let year = Number(month.slice(0, 4));
  let mon = Number(month.slice(5, 7)) - 1;
  if (mon < 1) {
    mon = 12;
    year -= 1;
  }
  return `${year}-${String(mon).padStart(2, "0")}`;
}

export function daysInMonth(month: string): number {
  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7));
  if (!year || !mon) return 31;
  return new Date(Date.UTC(year, mon, 0)).getUTCDate();
}

function vsBudget(spent: number, target: number, cap: number): string {
  const vsTarget = spent - target;
  const vsCap = spent - cap;
  const targetText =
    vsTarget > 0
      ? `${signedMoney(vsTarget)} over the ${formatMoneyExact(target)} target`
      : `${signedMoney(vsTarget)} under the ${formatMoneyExact(target)} target`;
  const capText =
    vsCap > 0
      ? `${signedMoney(vsCap)} over the ${formatMoneyExact(cap)} cap`
      : `${signedMoney(vsCap)} under the ${formatMoneyExact(cap)} cap`;
  return `${targetText} and ${capText}`;
}

function changeText(delta: number): string {
  if (delta > 0) return `up ${formatAccountBalance(delta)}`;
  if (delta < 0) return `down ${formatAccountBalance(Math.abs(delta))}`;
  return "flat";
}

function trendWord(delta: number): string {
  if (delta > 0) return "up";
  if (delta < 0) return "down";
  return "flat";
}

const TRANSFER_OR_PAYMENT = /\b(transfers?|payments?|autopay|pmt)\b/i;

export function isPurchaseCharge(item: Transaction): boolean {
  if (!(item.amount < 0)) return false;
  return !TRANSFER_OR_PAYMENT.test(`${item.category} ${item.merchant}`);
}

export function budgetPaceFacts(snapshot: Snapshot): BudgetPaceFacts {
  const money = snapshot.money;
  const currentMonth = snapshot.today.date.slice(0, 7);
  const day = Number(snapshot.today.date.slice(8, 10)) || 1;
  const monthDays = money.month === currentMonth && money.daysInMonth ? money.daysInMonth : daysInMonth(currentMonth);
  const daysLeft = Math.max(monthDays - day + 1, 1);
  const rolled = money.month !== currentMonth;
  const spent = rolled ? 0 : money.spent;
  const remainingTarget = money.target - spent;
  const remainingCap = money.cap - spent;
  const dailyAllowance = remainingTarget / daysLeft;
  const freshStart = rolled || day === 1;
  let lastMonthLine: string | null = null;
  if (freshStart) {
    if (money.month === previousMonth(currentMonth)) {
      lastMonthLine = `${monthName(money.month)} closed at ${formatMoneyExact(money.spent)}, ${vsBudget(money.spent, money.target, money.cap)}.`;
    } else if (money.pace?.previousClose?.trim()) {
      lastMonthLine = money.pace.previousClose.trim();
    }
  }
  return {
    currentMonth,
    day,
    daysInMonth: monthDays,
    daysLeft,
    spent,
    remainingTarget,
    remainingCap,
    dailyAllowance,
    freshStart,
    lastMonthLine,
  };
}

function paceInsight(snapshot: Snapshot): MoneyInsight | null {
  const money = snapshot.money;
  if (!Number.isFinite(money.spent) || !Number.isFinite(money.target) || !Number.isFinite(money.cap)) return null;
  const facts = budgetPaceFacts(snapshot);
  const month = monthName(facts.currentMonth);
  if (facts.freshStart) {
    const left = facts.remainingTarget >= 0 ? formatMoneyExact(facts.remainingTarget) : formatMoneyExact(0);
    const allowance = formatMoneyExact(Math.max(facts.dailyAllowance, 0));
    const last = facts.lastMonthLine ? ` ${facts.lastMonthLine}` : "";
    return {
      id: "pace",
      text: `${month} is a fresh start. ${left} of the ${formatMoneyExact(money.target)} target is left, about ${allowance} a day for ${facts.daysLeft} days.${last}`,
    };
  }
  const allowance =
    facts.remainingTarget > 0
      ? ` About ${formatMoneyExact(facts.dailyAllowance)} a day is left for the remaining ${facts.daysLeft} days.`
      : "";
  return {
    id: "pace",
    text: `${month} spent is ${formatMoneyExact(facts.spent)}, ${vsBudget(facts.spent, money.target, money.cap)}.${allowance}`,
  };
}

function categoriesInsight(snapshot: Snapshot): MoneyInsight | null {
  const facts = budgetPaceFacts(snapshot);
  const month = monthName(facts.currentMonth);
  const lines = snapshot.money.month === facts.currentMonth ? snapshot.money.lines : [];
  const spentLines = lines.filter((line) => line.spent > 0);
  if (facts.freshStart && facts.spent === 0) {
    return { id: "categories", text: `${month} spending has not started yet.` };
  }
  if (spentLines.length === 0) {
    if (lines.length === 0) return null;
    return { id: "categories", text: `${month} spending has not started yet.` };
  }
  const top = [...spentLines].sort((a, b) => b.spent - a.spent).slice(0, 3);
  const parts = top.map((line) => `${line.name} ${formatMoneyExact(line.spent)} of ${formatMoneyExact(line.budget)}`);
  return { id: "categories", text: `Top spending this month: ${parts.join(", ")}.` };
}

function netWorthInsight(snapshot: Snapshot): MoneyInsight | null {
  const money = snapshot.money;
  if (!money.netWorth) return null;
  const window = historyWindow(money.history, snapshot.today.date);
  if (window && window.points.length >= 2) {
    const first = window.points[0];
    const last = window.points[window.points.length - 1];
    if (!first || !last) return null;
    const change90 = last.value - first.value;
    const cutoff = addIsoDays(last.date, -30);
    const prior30 = [...window.points].reverse().find((point) => point.date <= cutoff) ?? first;
    const change30 = last.value - prior30.value;
    const short = window.historySince ? `History starts ${window.historySince}. ` : "";
    const span = window.historySince ? "since then" : "over 90 days";
    return {
      id: "netWorth",
      text: `${short}Net worth is ${formatAccountBalance(money.netWorth.value)}, ${changeText(change90)} ${span} and ${changeText(change30)} over the last 30 days. The trend is ${trendWord(change90)}.`,
    };
  }
  if (money.netWorth.delta !== undefined && money.netWorth.since) {
    return {
      id: "netWorth",
      text: `Net worth is ${formatAccountBalance(money.netWorth.value)}, ${changeText(money.netWorth.delta)} since ${formatReadableDate(money.netWorth.since)}. The trend is ${trendWord(money.netWorth.delta)}.`,
    };
  }
  return {
    id: "netWorth",
    text: `Net worth is ${formatAccountBalance(money.netWorth.value)}.`,
  };
}

function upcomingInsight(snapshot: Snapshot): MoneyInsight | null {
  const groups = groupUpcoming(snapshot.money, snapshot.today.date);
  if (groups.next7.length === 0) return null;
  const total = groups.next7.reduce((sum, item) => sum + item.amount, 0);
  const largest = groups.next7.reduce((best, item) => (item.amount > best.amount ? item : best));
  return {
    id: "upcoming",
    text: `Next 7 days: ${formatMoneyExact(total)} due, largest ${largest.name} ${formatMoneyExact(largest.amount)}. See Upcoming.`,
  };
}

function chargeInsight(snapshot: Snapshot): MoneyInsight | null {
  const month = snapshot.today.date.slice(0, 7);
  const charges = snapshot.money.transactions.filter((item) => item.date.startsWith(month) && isPurchaseCharge(item));
  if (charges.length === 0) return null;
  const largest = charges.reduce((best, item) => (Math.abs(item.amount) > Math.abs(best.amount) ? item : best));
  return {
    id: "charge",
    text: `Largest purchase this month: ${largest.merchant}, ${formatMoneyExact(Math.abs(largest.amount))} on ${formatReadableDate(largest.date)}.`,
  };
}

export function moneyInsights(snapshot: Snapshot): MoneyInsight[] {
  return [paceInsight(snapshot), categoriesInsight(snapshot), netWorthInsight(snapshot), upcomingInsight(snapshot), chargeInsight(snapshot)].filter(
    (item): item is MoneyInsight => item !== null,
  );
}

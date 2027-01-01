import { formatMoneyExact } from "./format";
import { formatLongDate } from "./time";
import type { CourseraChallenge, Exercise, ScheduleBlock, TspHolding } from "./types";

const SHORT_TITLE_MAX = 24;

export function deriveShortTitle(text: string): string {
  const source = text.trim();
  const cuts = [" · ", ":", " - "]
    .map((separator) => source.indexOf(separator))
    .filter((index) => index >= 0);
  const cut = cuts.length > 0 ? Math.min(...cuts) : source.length;
  const short = source.slice(0, cut).trim() || source;
  if (short.length <= SHORT_TITLE_MAX) return short;
  return `${short.slice(0, SHORT_TITLE_MAX - 1).trimEnd()}…`;
}

export function scheduleShortTitle(block: Pick<ScheduleBlock, "title" | "label">): string {
  const explicit = block.title?.trim();
  if (explicit) return explicit;
  return deriveShortTitle(block.label);
}

export function scheduleLongDetail(block: Pick<ScheduleBlock, "title" | "label" | "detail">): string | undefined {
  const detail = block.detail?.trim();
  if (detail) return detail;
  if (block.title?.trim()) return undefined;
  const full = block.label.trim();
  return full && full !== scheduleShortTitle(block) ? full : undefined;
}

export type BudgetTone = "" | "watch" | "over";

export function budgetTone(spent: number, target: number, cap: number): BudgetTone {
  if (spent > cap) return "over";
  if (spent > target) return "watch";
  return "";
}

export function budgetStatusText(spent: number, target: number, cap: number): string {
  const vsTarget = spent - target;
  const vsCap = spent - cap;
  if (vsCap > 0) {
    return `Over the cap by ${formatMoneyExact(vsCap)} · ${formatMoneyExact(vsTarget)} over target`;
  }
  if (vsTarget > 0) {
    return `${formatMoneyExact(vsTarget)} over target · ${formatMoneyExact(Math.abs(vsCap))} under the cap`;
  }
  return `${formatMoneyExact(Math.abs(vsTarget))} under target · ${formatMoneyExact(Math.abs(vsCap))} under the cap`;
}

const REST_PART = /^\s*rest\s*:/i;
const ISO_DATE = /\b(\d{4}-\d{2}-\d{2})\b/;
const MONTH_DAY =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?\b/i;

const MONTHS: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

export function tspDisplayName(tsp: TspHolding | undefined): string {
  const named = tsp?.name?.trim() || tsp?.label?.trim();
  return named && named.length > 0 ? named : "TSP";
}

export function isRestLine(line: string): boolean {
  return REST_PART.test(line);
}

export function prescriptionLines(exercise: Exercise): string[] {
  return exercise.lines
    .map((line) =>
      line
        .split("·")
        .map((part) => part.trim())
        .filter((part) => part.length > 0 && !REST_PART.test(part))
        .join(" · "),
    )
    .filter((line) => line.length > 0);
}

export function exerciseRestLabel(exercise: Exercise): string | null {
  const direct = exercise.rest?.trim();
  if (direct) return direct;
  for (const line of exercise.lines) {
    for (const part of line.split("·")) {
      const match = /^\s*rest\s*:\s*(.+)$/i.exec(part);
      if (match?.[1]?.trim()) return match[1].trim();
    }
  }
  return null;
}

export function restChipText(exercise: Exercise): string | null {
  const rest = exerciseRestLabel(exercise)?.replace(/^\s*rest\s*:\s*/i, "").trim();
  return rest ? `Rest: ${rest}` : null;
}

export function supersetMeta(rounds: number, restSec: number | null | undefined): string {
  if (typeof restSec === "number" && restSec > 0) return `Rounds: ${rounds} · Rest: ${restSec} sec`;
  return `Rounds: ${rounds}`;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function parseChallengeDue(text: string, snapshotDate: string): string | null {
  const iso = ISO_DATE.exec(text);
  if (iso) return iso[1];
  const monthDay = MONTH_DAY.exec(text);
  if (!monthDay) return null;
  const month = MONTHS[monthDay[1].toLowerCase()];
  const day = Number(monthDay[2]);
  if (!month || !Number.isInteger(day) || day < 1 || day > 31) return null;
  const year = snapshotDate.slice(0, 4);
  return `${year}-${month}-${pad2(day)}`;
}

function challengeTitle(challenge: CourseraChallenge): string {
  return challenge.title
    .replace(/\s*[·•-]?\s*due today\b/gi, "")
    .replace(/\s*[·•-]?\s*overdue\b.*$/gi, "")
    .replace(/\s*[·•-]?\s*due\s+\d{4}-\d{2}-\d{2}\b/gi, "")
    .replace(/\s*[·•-]?\s*due\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?\b/gi, "")
    .trim();
}

function shortDate(isoDate: string): string {
  const long = formatLongDate(isoDate);
  const parts = long.split(", ");
  return parts[1] ?? isoDate;
}

function resolveChallengeDue(challenge: CourseraChallenge, snapshotDate: string): string | null {
  if (challenge.due) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(challenge.due)) return challenge.due;
    return parseChallengeDue(challenge.due, snapshotDate);
  }
  return parseChallengeDue(challenge.title, snapshotDate);
}

export function formatChallenge(challenge: CourseraChallenge, snapshotDate: string): string {
  const due = resolveChallengeDue(challenge, snapshotDate);
  const title = challengeTitle(challenge) || challenge.title;
  if (!due) {
    return title.replace(/\bdue today\b/gi, "").replace(/\s{2,}/g, " ").trim() || challenge.title;
  }
  const dateLabel = shortDate(due);
  if (due < snapshotDate) return `${title} · Overdue ${dateLabel}`;
  if (due === snapshotDate) return `${title} · due today`;
  return `${title} · due ${dateLabel}`;
}

export function challengeIsOverdue(challenge: CourseraChallenge, snapshotDate: string): boolean {
  const due = resolveChallengeDue(challenge, snapshotDate);
  return Boolean(due && due < snapshotDate);
}

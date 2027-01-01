import type { ClassifiedBlock, ScheduleBlock, StaleLevel } from "./types";

export const HUB_TIMEZONE = "America/Los_Angeles";

const DATE_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: HUB_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  weekday: "long",
});

const TIME_DISPLAY = new Intl.DateTimeFormat("en-US", {
  timeZone: HUB_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
});

const DATE_DISPLAY = new Intl.DateTimeFormat("en-US", {
  timeZone: HUB_TIMEZONE,
  weekday: "long",
  month: "long",
  day: "numeric",
});

const SHORT_DATE = new Intl.DateTimeFormat("en-US", {
  timeZone: HUB_TIMEZONE,
  month: "short",
  day: "numeric",
});

const MONTH_YEAR = new Intl.DateTimeFormat("en-US", {
  timeZone: HUB_TIMEZONE,
  month: "long",
  year: "numeric",
});

export interface ZonedClock {
  date: string;
  minutes: number;
  weekday: string;
}

function partValue(
  parts: Intl.DateTimeFormatPart[],
  type: Intl.DateTimeFormatPartTypes,
): string {
  return parts.find((part) => part.type === type)?.value ?? "";
}

export function zonedClock(instant: Date = new Date()): ZonedClock {
  const parts = DATE_PARTS.formatToParts(instant);
  const year = partValue(parts, "year");
  const month = partValue(parts, "month");
  const day = partValue(parts, "day");
  const hour = Number(partValue(parts, "hour"));
  const minute = Number(partValue(parts, "minute"));
  return {
    date: `${year}-${month}-${day}`,
    minutes: hour * 60 + minute,
    weekday: partValue(parts, "weekday"),
  };
}

export function parseHhmm(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function addIsoDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (!year || !month || !day) return isoDate;
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function isoDayDiff(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.round((end - start) / 86_400_000);
}

export function formatHhmm(value: string): string {
  const minutes = parseHhmm(value);
  if (minutes === null) return value;
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function blockTimeLabel(block: ScheduleBlock): string {
  const start = formatHhmm(block.start);
  if (!block.end) return start;
  return `${start}–${formatHhmm(block.end)}`;
}

export function isBlockDone(
  block: ScheduleBlock,
  nowMinutes: number,
  dayDate: string,
  todayDate: string,
): boolean {
  if (dayDate < todayDate) return true;
  if (dayDate > todayDate) return false;
  const start = parseHhmm(block.start);
  if (start === null) return false;
  if (!block.end) return nowMinutes >= start;
  const end = parseHhmm(block.end);
  if (end === null) return nowMinutes >= start;
  return nowMinutes >= end;
}

export function isBlockCurrent(
  block: ScheduleBlock,
  nowMinutes: number,
  dayDate: string,
  todayDate: string,
): boolean {
  if (dayDate !== todayDate || !block.end) return false;
  const start = parseHhmm(block.start);
  const end = parseHhmm(block.end);
  if (start === null || end === null) return false;
  return nowMinutes >= start && nowMinutes < end;
}

export function classifyDayBlocks(
  blocks: ScheduleBlock[],
  dayDate: string,
  clock: ZonedClock,
): ClassifiedBlock[] {
  const classified = blocks.map((block) => {
    const done = isBlockDone(block, clock.minutes, dayDate, clock.date);
    const current = isBlockCurrent(block, clock.minutes, dayDate, clock.date);
    return {
      ...block,
      end: block.end ?? null,
      timeLabel: blockTimeLabel(block),
      phase: done ? ("done" as const) : current ? ("current" as const) : ("upcoming" as const),
    };
  });

  if (dayDate !== clock.date) return classified;

  const currentIndex = classified.findIndex((block) => block.phase === "current");
  const nextIndex =
    currentIndex >= 0
      ? currentIndex
      : classified.findIndex((block) => block.phase === "upcoming");

  return classified.map((block, index) => {
    if (index !== nextIndex) return block;
    if (block.phase === "done") return block;
    return { ...block, phase: block.phase === "current" ? "current" : "next" };
  });
}

export function staleLevel(generatedAt: string, now: Date = new Date()): StaleLevel {
  const generated = Date.parse(generatedAt);
  if (Number.isNaN(generated)) return "stale";
  const ageMs = now.getTime() - generated;
  if (ageMs > 24 * 60 * 60 * 1000) return "stale";
  if (ageMs > 12 * 60 * 60 * 1000) return "aging";
  return "fresh";
}

export function formatUpdatedStamp(iso: string, now: Date = new Date()): string {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return "Updated time unknown";
  const then = zonedClock(instant);
  const today = zonedClock(now);
  const time = TIME_DISPLAY.format(instant);
  if (then.date === today.date) return `Updated ${time}`;
  return `Updated ${SHORT_DATE.format(instant)}, ${time}`;
}

export function formatLongDate(isoDate: string): string {
  const instant = dateAtNoonUtcGuess(isoDate);
  return DATE_DISPLAY.format(instant);
}

export function formatMonthTitle(month: string): string {
  const instant = dateAtNoonUtcGuess(`${month}-01`);
  return MONTH_YEAR.format(instant);
}

export function formatMoneyUpdated(iso: string): string {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return "Finance updated time unknown";
  return `Finance updated ${SHORT_DATE.format(instant)}, ${TIME_DISPLAY.format(instant)}`;
}

function dateAtNoonUtcGuess(isoDate: string): Date {
  return new Date(`${isoDate}T20:00:00.000Z`);
}

export function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const utc = Date.UTC(year, month - 1, day + days);
  const next = new Date(utc);
  const yyyy = next.getUTCFullYear();
  const mm = String(next.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(next.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

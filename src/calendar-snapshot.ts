import { isReminderTimestamp } from "./reminders-snapshot";
import { glanceBullets } from "./glance";
import type { GlanceItem, Snapshot } from "./types";

export const CALENDAR_SNAPSHOT_PATH = "/api/queue/calendar-snapshot";
export const MAX_CALENDAR_SNAPSHOT_BYTES = 256 * 1024;

export interface CalendarEvent {
  id: string;
  title: string;
  calendar: string | null;
  start: string;
  end: string;
  allDay: boolean;
  location: string | null;
  notes: string | null;
}

export interface CalendarSnapshot {
  schemaVersion: 1;
  updatedAt: string;
  source: "apple-calendar";
  events: CalendarEvent[];
}

export interface StoredCalendarSnapshot extends CalendarSnapshot {
  receivedAt: string;
}

type Validation = { ok: true; value: CalendarSnapshot } | { ok: false; field: string };
const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nullable = (v: unknown): boolean => v === null || typeof v === "string";

function validDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export function pacificDate(value: number | Date = Date.now()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(value));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return get("year") + "-" + get("month") + "-" + get("day");
}

export function nextDate(day: string): string {
  const d = new Date(day + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function localParts(ms: number): { date: string; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  return { date: get("year") + "-" + get("month") + "-" + get("day"), hour: Number(get("hour")), minute: Number(get("minute")) };
}

function midnight(day: string): number {
  // Los Angeles is UTC-7 or UTC-8.
  const utc = Date.parse(day + "T00:00:00Z");
  for (const offset of [7, 8]) {
    const candidate = utc + offset * 3600000;
    const p = localParts(candidate);
    if (p.date === day && p.hour === 0 && p.minute === 0) return candidate;
  }
  return utc + 8 * 3600000;
}

function localTime(day: string): number {
  return midnight(day);
}

export function validateCalendarSnapshot(v: unknown): Validation {
  const bad = (field: string): Validation => ({ ok: false, field });
  if (!record(v)) return bad("$");
  for (const k of Object.keys(v)) if (!["schemaVersion", "updatedAt", "source", "events"].includes(k)) return bad(k);
  if (v.schemaVersion !== 1) return bad("schemaVersion");
  if (!isReminderTimestamp(v.updatedAt)) return bad("updatedAt");
  if (v.source !== "apple-calendar") return bad("source");
  if (!Array.isArray(v.events)) return bad("events");
  const ids = new Set<string>();
  for (let i = 0; i < v.events.length; i++) {
    const e: unknown = v.events[i];
    const p = "events[" + i + "]";
    if (!record(e)) return bad(p);
    for (const k of Object.keys(e)) {
      if (!["id", "title", "calendar", "start", "end", "allDay", "location", "notes"].includes(k)) return bad(p + "." + k);
    }
    if (typeof e.id !== "string" || !e.id.trim() || ids.has(e.id)) return bad(p + ".id");
    ids.add(e.id);
    if (typeof e.title !== "string") return bad(p + ".title");
    if (typeof e.allDay !== "boolean") return bad(p + ".allDay");
    for (const k of ["calendar", "location", "notes"]) if (!nullable(e[k])) return bad(p + "." + k);
    for (const k of ["start", "end"]) {
      const value = e[k];
      if (!(isReminderTimestamp(value) || (e.allDay && validDate(value)))) return bad(p + "." + k);
    }
    const instant = (value: string) => validDate(value) ? localTime(value) : Date.parse(value);
    if (instant(e.end as string) < instant(e.start as string)) return bad(p + ".end");
  }
  return { ok: true, value: v as unknown as CalendarSnapshot };
}

export function parseStoredCalendarSnapshot(v: unknown): StoredCalendarSnapshot | null {
  if (!record(v) || !isReminderTimestamp(v.receivedAt)) return null;
  const { receivedAt, ...rest } = v;
  const parsed = validateCalendarSnapshot(rest);
  return parsed.ok ? { ...parsed.value, receivedAt } : null;
}

function eventDay(value: string): string {
  return validDate(value) ? value : pacificDate(Date.parse(value));
}

export function eventsOnDay(calendar: CalendarSnapshot, day: string): CalendarEvent[] {
  const begin = midnight(day), finish = midnight(nextDate(day));
  const startMs = (e: CalendarEvent) => validDate(e.start) ? midnight(e.start) : Date.parse(e.start);
  return calendar.events.filter((e) => {
    if (e.allDay) {
      const first = eventDay(e.start);
      if (day < first) return false;
      const p = localParts(validDate(e.end) ? midnight(e.end) : Date.parse(e.end));
      let lastExclusive: string;
      if (validDate(e.end) || (p.hour === 0 && p.minute === 0)) lastExclusive = eventDay(e.end);
      else lastExclusive = nextDate(eventDay(e.end));
      if (lastExclusive <= first) lastExclusive = nextDate(first);
      return day < lastExclusive;
    }
    const start = Date.parse(e.start), end = Date.parse(e.end);
    if (start === end) return start >= begin && start < finish;
    return start < finish && end > begin;
  }).sort((a, b) => Number(b.allDay) - Number(a.allDay) || startMs(a) - startMs(b));
}

function clockParts(value: string): { text: string; period: string } {
  const p = localParts(Date.parse(value));
  const hour = p.hour % 12 || 12;
  return {
    text: p.minute === 0 ? String(hour) : hour + ":" + String(p.minute).padStart(2, "0"),
    period: p.hour >= 12 ? "PM" : "AM",
  };
}

export function calendarTime(e: CalendarEvent, day: string): string {
  if (e.allDay) return "All Day";
  const a = clockParts(e.start), b = clockParts(e.end);
  const start = a.text + " " + a.period;
  const end = b.text + " " + b.period;
  if (eventDay(e.start) < day) {
    return eventDay(e.end) > day ? "All Day" : "Until " + end;
  }
  if (Date.parse(e.start) === Date.parse(e.end)) return start;
  if (eventDay(e.end) > day) return "From " + start;
  if (a.period === b.period) return a.text + " to " + end;
  return start + " to " + end;
}

export function calendarBullet(e: CalendarEvent, day: string, label: "Today" | "Tomorrow"): string {
  const title = "“" + e.title.trim() + "”";
  if (e.allDay) return label + " has an all-day event: " + title + ".";
  const a = clockParts(e.start);
  let when: string;
  if (eventDay(e.start) < day) {
    when = eventDay(e.end) > day ? "all day" : "until " + clockParts(e.end).text + " " + clockParts(e.end).period;
  } else if (Date.parse(e.start) === Date.parse(e.end) || eventDay(e.end) > day) {
    when = "at " + a.text + " " + a.period;
  } else {
    when = "from " + calendarTime(e, day);
  }
  return label + " " + when + ": " + title + ".";
}

export function calendarReferenceDate(snapshot: Snapshot, now = Date.now()): string {
  const current = pacificDate(now);
  return current > snapshot.today.date ? current : snapshot.today.date;
}

export function isCalendarText(text: string): boolean {
  const t = text.toLowerCase();
  return t.includes("calendar") || t.includes("all-day") || t.includes("event");
}

function splitGlance(text: string): string[] {
  const quotes: string[] = [];
  const protectedText = text.replace(/“[^”]*”|"[^"]*"/g, (q) => {
    quotes.push(q);
    return "\uE000" + (quotes.length - 1) + "\uE001" + (/[.!?][”"]$/.test(q) ? "\n" : "");
  });
  return protectedText.split(/\n+|(?<=[.!?])\s+|;\s+/)
    .map((p) => p.replace(/\uE000(\d+)\uE001/g, (_, i) => quotes[Number(i)] ?? "").trim())
    .filter(Boolean);
}

export function selectCalendar(snapshot: Snapshot, live: CalendarSnapshot | null): CalendarSnapshot | undefined {
  const saved = snapshot.today.calendar;
  if (!live) return saved;
  const baseline = Date.parse(saved?.updatedAt ?? snapshot.generatedAt);
  const time = Date.parse(live.updatedAt);
  if (saved) return time >= baseline ? live : saved;
  return time > baseline ? live : undefined;
}

export function withCalendar(snapshot: Snapshot, calendar: CalendarSnapshot, todayDate = snapshot.today.date): Snapshot {
  const tomorrow = nextDate(todayDate);
  const generated: GlanceItem[] = [];
  for (const [day, label] of [[todayDate, "Today"], [tomorrow, "Tomorrow"]] as const) {
    const events = eventsOnDay(calendar, day);
    if (events.length === 0 && label === "Today") {
      generated.push({
        id: "live-calendar-empty", short: "No calendar events today.", kind: "calendar",
        detail: { events: [{ title: "No calendar events today", when: "Today" }] },
        link: { label: "Open Schedule", tab: "schedule" },
      });
    }
    events.forEach((e) => {
      const notes = [e.location, e.notes].filter((x): x is string => Boolean(x && x.trim())).join(" · ");
      generated.push({
        id: "live-calendar-" + day + "-" + e.id,
        short: calendarBullet(e, day, label),
        kind: "calendar",
        detail: { events: [{ title: e.title, when: label + " · " + calendarTime(e, day), ...(notes ? { notes } : {}) }] },
        link: { label: "Open Schedule", tab: "schedule" },
      });
    });
  }
  const existing: GlanceItem[] = snapshot.today.glanceItems?.length
    ? snapshot.today.glanceItems
    : glanceBullets(snapshot).map((short, i) => ({
        id: "glance-" + (i + 1), short, kind: isCalendarText(short) ? "calendar" : "other", detail: { notes: short }, link: null,
      }));

  // Synthesized fallback bullets should not become extra details.
  const previousIds = new Set(existing.filter((i) => i.kind === "calendar").flatMap((i) => (i.detail.events ?? []).map((e) => e.title.toLowerCase())));
  const items: GlanceItem[] = [];
  let inserted = false;
  for (const item of existing) {
    if (item.kind === "calendar") {
      if (!inserted) {
        items.push(...generated);
        inserted = true;
      }
    } else {
      items.push(item);
    }
  }
  if (!inserted) items.push(...generated);

  const oldText = snapshot.today.glance ?? "";
  const retained = splitGlance(oldText).filter((part) => {
    if (isCalendarText(part)) return false;
    return !Array.from(previousIds).some((title) => title.length > 0 && (part.toLowerCase().includes("“" + title) || part.toLowerCase().includes('"' + title)));
  });
  const glance = [...retained, ...generated.map((i) => i.short)].join("\n");
  const clean: CalendarSnapshot = {
    schemaVersion: calendar.schemaVersion, updatedAt: calendar.updatedAt, source: calendar.source, events: calendar.events,
  };
  return {
    ...snapshot,
    today: { ...snapshot.today, glance, glanceItems: items, calendar: clean },
  };
}

let calendarSequence = 0;
let calendarListener: ((live: StoredCalendarSnapshot | null) => void) | null = null;
export function setLiveCalendarListener(listener: (live: StoredCalendarSnapshot | null) => void): void {
  calendarListener = listener;
}
export function receiveLiveCalendar(data: Record<string, unknown>, sequence: number): void {
  if (!("calendarSnapshot" in data) || sequence < calendarSequence) return;
  calendarSequence = sequence;
  calendarListener?.(parseStoredCalendarSnapshot(data.calendarSnapshot));
}

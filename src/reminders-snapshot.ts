import { receiveLiveCalendar } from "./calendar-snapshot";
import type { AppleReminderItem, RemindersSection, Snapshot } from "./types";

export const REMINDERS_SNAPSHOT_PATH = "/api/queue/reminders-snapshot";
export const MAX_REMINDERS_SNAPSHOT_BYTES = 256 * 1024;

export interface ReminderSnapshotItem {
  id: string;
  title: string;
  list: string | null;
  due: string | null;
  allDay: boolean;
  repeat: string | null;
  completed: boolean;
  notes: string | null;
  createdAt?: string | null;
  clientId?: string | null;
  notesExcerpt?: string | null;
}

export interface RemindersSnapshot {
  schemaVersion: 1;
  updatedAt: string;
  status: "ok" | "stale" | "unavailable";
  source: string;
  shoppingCount: number;
  items: ReminderSnapshotItem[];
}

export interface StoredRemindersSnapshot extends RemindersSnapshot {
  receivedAt: string;
}

export type ReminderValidation =
  | { ok: true; value: RemindersSnapshot }
  | { ok: false; field: string };

function record(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function nullableString(v: unknown): boolean {
  return v === null || typeof v === "string";
}

function validDate(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

export function isReminderTimestamp(v: unknown): v is string {
  if (typeof v !== "string") return false;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/.exec(v);
  if (!m || !validDate(m[1])) return false;
  if (Number(m[2]) > 23 || Number(m[3]) > 59 || Number(m[4] ?? 0) > 59) return false;
  return Number.isFinite(Date.parse(v));
}

function validDue(v: unknown): boolean {
  if (v === null) return true;
  if (typeof v !== "string") return false;
  if (validDate(v)) return true;
  if (isReminderTimestamp(v)) return true;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?$/.exec(v);
  return Boolean(m && validDate(m[1]) && Number(m[2]) <= 23 && Number(m[3]) <= 59 && Number(m[4] ?? 0) <= 59);
}

const TOP_FIELDS = new Set(["schemaVersion", "updatedAt", "status", "source", "shoppingCount", "items"]);
const ITEM_FIELDS = new Set(["id", "title", "list", "due", "allDay", "repeat", "completed", "notes", "createdAt", "clientId", "notesExcerpt"]);

export function validateRemindersSnapshot(v: unknown): ReminderValidation {
  const bad = (field: string): ReminderValidation => ({ ok: false, field });
  if (!record(v)) return bad("$");
  for (const k of Object.keys(v)) if (!TOP_FIELDS.has(k)) return bad(k);
  if (v.schemaVersion !== 1) return bad("schemaVersion");
  if (!isReminderTimestamp(v.updatedAt)) return bad("updatedAt");
  if (v.status !== "ok" && v.status !== "stale" && v.status !== "unavailable") return bad("status");
  if (typeof v.source !== "string" || !v.source.trim()) return bad("source");
  if (typeof v.shoppingCount !== "number" || !Number.isSafeInteger(v.shoppingCount) || v.shoppingCount < 0) return bad("shoppingCount");
  if (!Array.isArray(v.items)) return bad("items");
  const ids = new Set<string>();
  for (let i = 0; i < v.items.length; i++) {
    const item: unknown = v.items[i];
    const p = "items[" + i + "]";
    if (!record(item)) return bad(p);
    for (const k of Object.keys(item)) if (!ITEM_FIELDS.has(k)) return bad(p + "." + k);
    if (typeof item.id !== "string" || !item.id.trim() || ids.has(item.id)) return bad(p + ".id");
    ids.add(item.id);
    if (typeof item.title !== "string") return bad(p + ".title");
    if (!nullableString(item.list)) return bad(p + ".list");
    if (!validDue(item.due)) return bad(p + ".due");
    if (typeof item.allDay !== "boolean") return bad(p + ".allDay");
    if (!nullableString(item.repeat)) return bad(p + ".repeat");
    if (typeof item.completed !== "boolean") return bad(p + ".completed");
    if (!nullableString(item.notes)) return bad(p + ".notes");
    for (const k of ["createdAt", "clientId", "notesExcerpt"]) {
      if (k in item && !nullableString(item[k])) return bad(p + "." + k);
    }
  }
  return { ok: true, value: v as unknown as RemindersSnapshot };
}

export function parseStoredRemindersSnapshot(v: unknown): StoredRemindersSnapshot | null {
  if (!record(v) || !isReminderTimestamp(v.receivedAt)) return null;
  const { receivedAt, ...rest } = v;
  const parsed = validateRemindersSnapshot(rest);
  return parsed.ok ? { ...parsed.value, receivedAt } : null;
}

function squash(s: string | null | undefined): string {
  return (s ?? "").split(/\s+/).filter(Boolean).join(" ");
}

export function toRemindersSection(live: RemindersSnapshot): RemindersSection {
  const items: AppleReminderItem[] = [];
  for (const entry of live.items) {
    const id = entry.id.trim();
    const title = squash(entry.title);
    if (!id || !title) continue;
    const item: AppleReminderItem = {
      id,
      title,
      list: squash(entry.list) || "Reminders",
      due: entry.due,
      allDay: entry.allDay,
      repeat: entry.repeat && entry.repeat.trim() ? entry.repeat : null,
      completed: entry.completed,
    };
    if (entry.createdAt?.trim()) item.createdAt = entry.createdAt.trim();
    if (entry.clientId?.trim()) item.clientId = entry.clientId.trim();
    if (entry.notesExcerpt?.trim()) item.notesExcerpt = Array.from(squash(entry.notesExcerpt)).slice(0, 200).join("");
    items.push(item);
  }
  return {
    status: live.status,
    updatedAt: live.updatedAt,
    shoppingCount: live.shoppingCount,
    items,
  };
}

/** Use the live D1 reminders unless they are missing or older than snapshot.json's. */
export function selectReminders(base: RemindersSection | undefined, live: StoredRemindersSnapshot | null): RemindersSection | undefined {
  if (!live) return base;
  if (!base) return toRemindersSection(live);
  const baseTime = base.updatedAt ? Date.parse(base.updatedAt) : NaN;
  const liveTime = Date.parse(live.updatedAt);
  if (Number.isFinite(baseTime) && liveTime < baseTime) return base;
  return toRemindersSection(live);
}

export function withSelectedReminders(snapshot: Snapshot, base: RemindersSection | undefined, baseFreshness: string | undefined, live: StoredRemindersSnapshot | null): Snapshot {
  const selected = selectReminders(base, live);
  const next = { ...snapshot };
  if (selected) next.reminders = selected;
  else delete next.reminders;
  const freshness = snapshot.freshness ? { ...snapshot.freshness } : undefined;
  if (selected && selected !== base && selected.updatedAt) {
    next.freshness = { ...(freshness ?? {}), reminders: selected.updatedAt };
  } else if (freshness) {
    if (baseFreshness !== undefined) freshness.reminders = baseFreshness;
    else delete freshness.reminders;
    next.freshness = freshness;
  }
  return next;
}

let liveReadSequence = 0;
let appliedReadSequence = 0;
let liveListener: ((live: StoredRemindersSnapshot | null) => void) | null = null;

export function setLiveRemindersListener(listener: (live: StoredRemindersSnapshot | null) => void): void {
  liveListener = listener;
}

export function beginLiveRemindersRead(): number {
  liveReadSequence += 1;
  return liveReadSequence;
}

export function receiveLiveReminders(data: Record<string, unknown>, sequence: number): void {
  receiveLiveCalendar(data, sequence);
  if (!("remindersSnapshot" in data) || sequence < appliedReadSequence) return;
  appliedReadSequence = sequence;
  liveListener?.(parseStoredRemindersSnapshot(data.remindersSnapshot));
}

let polling: Promise<void> | null = null;

export function pollLiveReminders(): Promise<void> {
  if (polling) return polling;
  polling = (async () => {
    const sequence = beginLiveRemindersRead();
    try {
      const res = await fetch("/api/state", {
        credentials: "same-origin",
        redirect: "manual",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (!res.ok || !(res.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) return;
      const data: unknown = await res.json();
      if (record(data) && data.ok !== false) receiveLiveReminders(data, sequence);
    } catch {
      // Offline: keep the reminders already shown.
    }
  })().finally(() => { polling = null; });
  return polling;
}

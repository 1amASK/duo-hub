import { zonedClock } from "./time";
import { beginLiveRemindersRead, receiveLiveReminders } from "./reminders-snapshot";

export type CreationStatus = "pending" | "processing" | "applied" | "cancelled" | "failed" | "conflict";

export interface CreatedReminder {
  clientId: string;
  title: string;
  list: string;
  due: string | null;
  allDay: boolean;
  notes: string | null;
  revision: number;
  mutationId: string;
  deletedAt: string | null;
  appleId: string | null;
  createdAt: string;
  updatedAt: string;
  queueId: string | null;
  queueCreatedAt: string | null;
  status: CreationStatus;
  dirty: boolean;
  matchedId?: string | null;
}

export interface AppleReminderLike {
  id: string;
  title: string;
  list: string;
  createdAt?: string | null;
  clientId?: string | null;
}

function uid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return "id-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
}

export function todayPacific(now: Date = new Date()): string {
  return zonedClock(now).date;
}

export function reminderDue(day: string, time: string): string | null {
  const t = time.trim();
  if (!t) return day;
  let m = /^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(t);
  if (!m) m = /^([01]?\d|2[0-3])([0-5]\d)$/.exec(t);
  if (!m) return null;
  const hh = m[1].padStart(2, "0");
  const mm = m[2];
  const wall = Date.parse(`${day}T${hh}:${mm}:00Z`);
  if (Number.isNaN(wall)) return null;
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
  const offsetAt = (instant: number): number => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(instant)).map((x) => [x.type, x.value]));
    const local = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
    return Math.round((local - instant) / 60000);
  };
  let offset = offsetAt(wall + 8 * 3600000);
  offset = offsetAt(wall - offset * 60000);
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  return `${day}T${hh}:${mm}:00${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

export function editableCreation(c: CreatedReminder): boolean {
  return !c.deletedAt && !c.matchedId && (c.status === "pending" || c.status === "failed");
}

export function newCreation(title: string, time: string, notes: string, now = new Date()): CreatedReminder {
  const clean = title.trim();
  if (!clean) throw new Error("Title is required");
  const day = todayPacific(now);
  const due = reminderDue(day, time);
  if (!due) throw new Error("Invalid time");
  const ts = now.toISOString();
  return {
    clientId: uid(), title: clean, list: "Reminders", due, allDay: !time.trim(),
    notes: notes.trim() || null, revision: 1, mutationId: uid(), deletedAt: null,
    appleId: null, createdAt: ts, updatedAt: ts, queueId: null, queueCreatedAt: null,
    status: "pending", dirty: true,
  };
}

export function editCreation(c: CreatedReminder, title: string, time: string, notes: string, now = new Date()): CreatedReminder | null {
  if (!editableCreation(c) || !title.trim()) return null;
  const day = c.due?.slice(0, 10) || todayPacific(now);
  const due = reminderDue(day, time);
  if (!due) return null;
  return {
    ...c, title: title.trim(), due, allDay: !time.trim(), notes: notes.trim() || null,
    revision: c.revision + 1, mutationId: uid(), updatedAt: now.toISOString(),
    dirty: true, status: "pending",
  };
}

export function removeCreation(c: CreatedReminder, now = new Date()): CreatedReminder | null {
  if (!editableCreation(c)) return null;
  const ts = now.toISOString();
  return { ...c, deletedAt: ts, updatedAt: ts, revision: c.revision + 1, mutationId: uid(), dirty: true, status: "cancelled" };
}

function norm(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Returns clientId -> Apple reminder id. Exact Apple ids take precedence. */
export function matchCreatedReminders(created: Record<string, CreatedReminder> | undefined, apple: AppleReminderLike[]): Map<string, string> {
  const matches = new Map<string, string>();
  const list = Object.values(created ?? {}).filter((c) => !c.deletedAt).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const used = new Set<string>();
  for (const c of list) {
    if (c.appleId) {
      used.add(c.appleId);
      const exact = apple.find((a) => a.id === c.appleId);
      if (exact) matches.set(c.clientId, exact.id);
    } else {
      const exact = apple.find((a) => a.clientId && a.clientId === c.clientId);
      if (exact && !used.has(exact.id)) {
        matches.set(c.clientId, exact.id);
        used.add(exact.id);
      }
    }
  }
  for (const c of list) {
    if (matches.has(c.clientId) || c.appleId) continue;
    if (c.matchedId) {
      if (!used.has(c.matchedId)) {
        used.add(c.matchedId);
        if (apple.some((a) => a.id === c.matchedId)) matches.set(c.clientId, c.matchedId);
      }
      continue;
    }
    if (c.dirty) continue;
    const queued = Date.parse(c.queueCreatedAt || c.createdAt);
    const candidates = apple
      .filter((a) => {
        if (used.has(a.id) || !a.createdAt) return false;
        if (a.clientId && a.clientId !== c.clientId) return false;
        const made = Date.parse(a.createdAt);
        return Number.isFinite(made) && made > queued && norm(a.title) === norm(c.title) && norm(a.list) === norm(c.list);
      })
      .sort((a, b) => Date.parse(a.createdAt!) - Date.parse(b.createdAt!));
    if (candidates[0]) {
      matches.set(c.clientId, candidates[0].id);
      used.add(candidates[0].id);
    }
  }
  return matches;
}

let syncChain: Promise<void> = Promise.resolve();

async function call(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  try {
    const res = await fetch(path, {
      credentials: "include", redirect: "manual", ...init,
      headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}) },
    });
    if (!(res.headers.get("content-type") ?? "").includes("application/json")) return { ok: false, status: res.status, data: null };
    const data = await res.json() as Record<string, unknown>;
    return { ok: res.ok && data.ok !== false, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

interface Holder { createdReminders?: Record<string, CreatedReminder> }

/**
 * Serialized sync against the live state holder. getState lets the caller keep
 * edits made while a request is in flight.
 */
export function syncCreatedReminders(
  getState: () => Holder,
  save: () => Promise<void>,
  pull = false,
): Promise<{ conflict: boolean }> {
  let conflict = false;
  const run = async () => {
    const ids = Object.keys(getState().createdReminders ?? {});
    for (const id of ids) {
      // Send successive edits to the same reminder in order.
      for (let attempt = 0; attempt < 5; attempt++) {
        const c = getState().createdReminders?.[id];
        if (!c?.dirty) break;
        const body = c.deletedAt
          ? { revision: c.revision, mutationId: c.mutationId }
          : { title: c.title, list: c.list, due: c.due, allDay: c.allDay, notes: c.notes, revision: c.revision, mutationId: c.mutationId };
        const res = await call(`/api/reminders/created/${encodeURIComponent(id)}`, {
          method: c.deletedAt ? "DELETE" : "PUT", body: JSON.stringify(body),
        });
        const current = getState().createdReminders?.[id];
        if (!current) break;
        const remote = res.data?.reminder as Omit<CreatedReminder, "dirty"> | undefined;
        if (res.ok && remote) {
          if (current.mutationId === c.mutationId) {
            getState().createdReminders![id] = { ...remote, dirty: false, ...(current.matchedId ? { matchedId: current.matchedId } : {}) };
          }
          await save();
          continue;
        }
        if (res.status === 409 && remote) {
          getState().createdReminders![id] = { ...remote, dirty: false };
          conflict = true;
          await save();
        }
        break;
      }
    }
    if (pull) {
      const liveRead = beginLiveRemindersRead();
      const res = await call("/api/state");
      if (res.ok && res.data) receiveLiveReminders(res.data, liveRead);
      if (res.ok && Array.isArray(res.data?.createdReminders)) {
        const state = getState();
        state.createdReminders ??= {};
        for (const remote of res.data!.createdReminders as Omit<CreatedReminder, "dirty">[]) {
          const current = state.createdReminders[remote.clientId];
          if (current?.dirty) continue;
          state.createdReminders[remote.clientId] = {
            ...remote, dirty: false,
            ...(current?.matchedId && current.mutationId === remote.mutationId ? { matchedId: current.matchedId } : {}),
          };
        }
        await save();
      }
    }
  };
  syncChain = syncChain.then(run, run).catch(() => undefined);
  return syncChain.then(() => ({ conflict }));
}

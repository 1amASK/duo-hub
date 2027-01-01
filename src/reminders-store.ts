import type { WorkGroup } from "./types";
import { fileMime, withFileName } from "./attachment-data";
import type { CreatedReminder } from "./created-reminders";
import { beginLiveRemindersRead, receiveLiveReminders } from "./reminders-snapshot";

export const MAX_NOTE_PHOTOS = 10;

export interface LocalPhoto {
  id: string;
  position: number;
  mimeType: string;
  dataUrl: string;
  createdAt: string;
}

export interface LocalNote {
  day: string;
  body: string;
  photos: LocalPhoto[];
  revision: number;
  updatedAt: string;
  syncedAt: string | null;
  dirty: boolean;
}

export interface ManualAgendaItem {
  id: string;
  day: string;
  title: string;
  time: string | null;
  group: WorkGroup;
  details: string | null;
  completed: boolean;
  deletedAt: string | null;
  revision: number;
  updatedAt: string;
  dirty: boolean;
}

export interface AgendaOverride {
  sourceId: string;
  notionPageId: string | null;
  hidden: boolean;
  doneOverride: boolean | null;
  titleOverride: string | null;
  timeOverride: string | null;
  groupOverride: WorkGroup | null;
  detailsOverride: string | null;
  overriddenFields: string[];
  revision: number;
  updatedAt: string;
  dirty: boolean;
}

export interface ReminderCheck {
  reminderId: string;
  due: string | null;
  completed: boolean;
  updatedAt: string;
  dirty: boolean;
}

export interface RemindersLocalState {
  notes: Record<string, LocalNote>;
  manualItems: Record<string, ManualAgendaItem>;
  overrides: Record<string, AgendaOverride>;
  reminderChecks: Record<string, ReminderCheck>;
  createdReminders?: Record<string, CreatedReminder>;
  lastSyncedAt: string | null;
  syncAvailable: boolean;
}

const DB_NAME = "duo-hub-reminders-v1";
const DB_VERSION = 1;
const STORE_KV = "kv";
const STATE_KEY = "state";

const EMPTY_STATE: RemindersLocalState = {
  notes: {},
  manualItems: {},
  overrides: {},
  reminderChecks: {},
  createdReminders: {},
  lastSyncedAt: null,
  syncAvailable: true,
};

let memState: RemindersLocalState = structuredClone(EMPTY_STATE);
let currentCreatedReminders: (() => Record<string, CreatedReminder> | undefined) | null = null;

export function registerCreatedRemindersSource(source: () => Record<string, CreatedReminder> | undefined): void {
  currentCreatedReminders = source;
}


function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_KV)) {
          db.createObjectStore(STORE_KV);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function loadLocalRemindersState(): Promise<RemindersLocalState> {
  const db = await openDb();
  if (!db) return structuredClone(memState);
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_KV, "readonly");
      const req = tx.objectStore(STORE_KV).get(STATE_KEY);
      req.onsuccess = () => {
        const val = req.result as Partial<RemindersLocalState> | undefined;
        if (val && typeof val === "object") {
          memState = {
            notes: val.notes ?? {},
            manualItems: val.manualItems ?? {},
            overrides: val.overrides ?? {},
            reminderChecks: val.reminderChecks ?? {},
            createdReminders: val.createdReminders ?? {},
            lastSyncedAt: val.lastSyncedAt ?? null,
            syncAvailable: val.syncAvailable !== false,
          };
        }
        resolve(structuredClone(memState));
      };
      req.onerror = () => resolve(structuredClone(memState));
    } catch {
      resolve(structuredClone(memState));
    }
  });
}

function newestCreation(incoming: CreatedReminder, stored: CreatedReminder | undefined): CreatedReminder {
  if (!stored || incoming.revision > stored.revision) return incoming;
  if (stored.revision > incoming.revision) return stored;
  if (incoming.mutationId !== stored.mutationId) return incoming;
  const chosen = stored.dirty === false && incoming.dirty ? stored : incoming;
  const other = chosen === stored ? incoming : stored;
  const matchedId = chosen.matchedId ?? other.matchedId;
  const appleId = chosen.appleId ?? other.appleId;
  return {
    ...chosen,
    appleId,
    ...(matchedId ? { matchedId } : {}),
  };
}

function mergeStoredCreations(
  incoming: Record<string, CreatedReminder> | undefined,
  stored: Record<string, CreatedReminder> | undefined,
): Record<string, CreatedReminder> {
  const merged = { ...(stored ?? {}) };
  for (const [id, c] of Object.entries(incoming ?? {})) merged[id] = newestCreation(c, merged[id]);
  return merged;
}

let saveChain: Promise<void> = Promise.resolve();

export function saveLocalRemindersState(next: RemindersLocalState): Promise<void> {
  const latestCreated = currentCreatedReminders?.();
  const snapshot = structuredClone(latestCreated ? { ...next, createdReminders: latestCreated } : next);
  const run = async (): Promise<void> => {
    const db = await openDb();
    if (!db) {
      snapshot.createdReminders = mergeStoredCreations(snapshot.createdReminders, memState.createdReminders);
      memState = snapshot;
      return;
    }
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_KV, "readwrite");
        const store = tx.objectStore(STORE_KV);
        const req = store.get(STATE_KEY);
        req.onsuccess = () => {
          const stored = req.result as Partial<RemindersLocalState> | undefined;
          snapshot.createdReminders = mergeStoredCreations(snapshot.createdReminders, stored?.createdReminders);
          store.put(snapshot, STATE_KEY);
          memState = snapshot;
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
    db.close();
  };
  saveChain = saveChain.then(run, run).catch(() => undefined);
  return saveChain;
}

export function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "id-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

export function formatSyncTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

export async function compressPhotoFile(file: File, allowFiles = false): Promise<LocalPhoto> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error("Could not read file"));
    reader.readAsDataURL(file);
  });

  const mime = fileMime(file);
  if ((allowFiles && !mime.startsWith("image/")) || (file.type && !file.type.startsWith("image/"))) {
    return {
      id: newId(),
      position: 0,
      mimeType: mime,
      dataUrl: withFileName(dataUrl, file.name, mime),
      createdAt: new Date().toISOString(),
    };
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Could not decode image"));
      image.src = dataUrl;
    });
    const maxSide = 1280;
    const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const compressed = canvas.toDataURL("image/jpeg", 0.8);
    return {
      id: newId(),
      position: 0,
      mimeType: "image/jpeg",
      dataUrl: compressed,
      createdAt: new Date().toISOString(),
    };
  } catch {
    return {
      id: newId(),
      position: 0,
      mimeType: file.type || "image/jpeg",
      dataUrl,
      createdAt: new Date().toISOString(),
    };
  }
}


async function apiFetch(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  try {
    const res = await fetch(path, {
      credentials: "include",
      redirect: "manual",
      ...init,
      headers: {
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
        ...(init?.headers ?? {}),
      },
    });
    if (res.type === "opaqueredirect" || res.status === 401 || res.status === 403 || res.status === 302) {
      return { ok: false, status: res.status || 401, data: null };
    }
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    if (!ct.includes("application/json")) {
      return { ok: false, status: res.status, data: null };
    }
    const data = (await res.json()) as Record<string, unknown>;
    return { ok: res.ok && data.ok !== false, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

export async function pullRemoteState(local: RemindersLocalState): Promise<RemindersLocalState> {
  const liveRead = beginLiveRemindersRead();
  const res = await apiFetch("/api/state");
  if (res.ok && res.data) receiveLiveReminders(res.data, liveRead);
  if (!res.ok || !res.data) {
    return { ...local, syncAvailable: res.status !== 503 && res.status !== 404 && res.status !== 0 };
  }
  const next = structuredClone(local);
  next.syncAvailable = true;
  next.lastSyncedAt = typeof res.data.serverTime === "string" ? res.data.serverTime : new Date().toISOString();

  const remoteNotes = Array.isArray(res.data.notes) ? (res.data.notes as Array<Record<string, unknown>>) : [];
  for (const rn of remoteNotes) {
    const day = typeof rn.day === "string" ? rn.day : "";
    if (!day) continue;
    const existing = next.notes[day];
    if (!existing || !existing.dirty) {
      next.notes[day] = {
        day,
        body: typeof rn.body === "string" ? rn.body : "",
        photos: existing?.photos ?? [],
        revision: typeof rn.revision === "number" ? rn.revision : 1,
        updatedAt: typeof rn.updatedAt === "string" ? rn.updatedAt : next.lastSyncedAt,
        syncedAt: typeof rn.updatedAt === "string" ? rn.updatedAt : next.lastSyncedAt,
        dirty: false,
      };
    }
  }

  const remoteManual = Array.isArray(res.data.manualItems) ? (res.data.manualItems as Array<Record<string, unknown>>) : [];
  for (const rm of remoteManual) {
    const id = typeof rm.id === "string" ? rm.id : "";
    if (!id) continue;
    const existing = next.manualItems[id];
    if (!existing || !existing.dirty) {
      next.manualItems[id] = {
        id,
        day: typeof rm.day === "string" ? rm.day : "",
        title: typeof rm.title === "string" ? rm.title : "",
        time: typeof rm.time === "string" ? rm.time : null,
        group: (rm.group as WorkGroup) || "your_tasks",
        details: typeof rm.details === "string" ? rm.details : null,
        completed: Boolean(rm.completed),
        deletedAt: null,
        revision: typeof rm.revision === "number" ? rm.revision : 1,
        updatedAt: typeof rm.updatedAt === "string" ? rm.updatedAt : next.lastSyncedAt,
        dirty: false,
      };
    }
  }

  const remoteOv = Array.isArray(res.data.overrides) ? (res.data.overrides as Array<Record<string, unknown>>) : [];
  for (const ro of remoteOv) {
    const sourceId = typeof ro.sourceId === "string" ? ro.sourceId : "";
    if (!sourceId) continue;
    const existing = next.overrides[sourceId];
    if (!existing || !existing.dirty) {
      next.overrides[sourceId] = {
        sourceId,
        notionPageId: typeof ro.notionPageId === "string" ? ro.notionPageId : null,
        hidden: Boolean(ro.hidden),
        doneOverride: typeof ro.doneOverride === "boolean" ? ro.doneOverride : null,
        titleOverride: typeof ro.titleOverride === "string" ? ro.titleOverride : null,
        timeOverride: typeof ro.timeOverride === "string" ? ro.timeOverride : null,
        groupOverride: (ro.groupOverride as WorkGroup) || null,
        detailsOverride: typeof ro.detailsOverride === "string" ? ro.detailsOverride : null,
        overriddenFields: Array.isArray(ro.overriddenFields) ? (ro.overriddenFields as string[]) : [],
        revision: typeof ro.revision === "number" ? ro.revision : 1,
        updatedAt: typeof ro.updatedAt === "string" ? ro.updatedAt : next.lastSyncedAt,
        dirty: false,
      };
    }
  }

  const remoteChecks = Array.isArray(res.data.reminderChecks) ? (res.data.reminderChecks as Array<Record<string, unknown>>) : [];
  for (const rc of remoteChecks) {
    const reminderId = typeof rc.reminderId === "string" ? rc.reminderId : "";
    if (!reminderId) continue;
    const existing = next.reminderChecks[reminderId];
    if (!existing || !existing.dirty) {
      next.reminderChecks[reminderId] = {
        reminderId,
        due: typeof rc.due === "string" ? rc.due : null,
        completed: Boolean(rc.completed),
        updatedAt: typeof rc.updatedAt === "string" ? rc.updatedAt : next.lastSyncedAt,
        dirty: false,
      };
    }
  }

  await saveLocalRemindersState(next);
  return next;
}


export async function pushNoteToRemote(note: LocalNote): Promise<{ synced: boolean; revision?: number; updatedAt?: string }> {
  const res = await apiFetch(`/api/notes/${encodeURIComponent(note.day)}`, {
    method: "PUT",
    body: JSON.stringify({
      body: note.body,
      photos: note.photos.map((p, idx) => ({ id: p.id, position: idx, mimeType: p.mimeType, dataUrl: p.dataUrl })),
    }),
  });
  if (!res.ok || !res.data?.note) return { synced: false };
  const rn = res.data.note as Record<string, unknown>;
  return {
    synced: true,
    revision: typeof rn.revision === "number" ? rn.revision : note.revision + 1,
    updatedAt: typeof rn.updatedAt === "string" ? rn.updatedAt : new Date().toISOString(),
  };
}

export async function pushManualItemToRemote(item: ManualAgendaItem): Promise<boolean> {
  if (item.deletedAt) {
    const res = await apiFetch(`/api/agenda/manual/${encodeURIComponent(item.id)}`, { method: "DELETE" });
    return res.ok;
  }
  const res = await apiFetch("/api/agenda/manual", {
    method: "POST",
    body: JSON.stringify({
      id: item.id,
      day: item.day,
      title: item.title,
      time: item.time,
      group: item.group,
      details: item.details,
      completed: item.completed,
    }),
  });
  return res.ok;
}

export async function pushOverrideToRemote(
  ov: AgendaOverride,
  opts?: { queueNotionDoesntApply?: boolean; queueNotionRestore?: boolean; title?: string },
): Promise<boolean> {
  const res = await apiFetch(`/api/agenda/overrides/${encodeURIComponent(ov.sourceId)}`, {
    method: "PUT",
    body: JSON.stringify({
      notionPageId: ov.notionPageId,
      hidden: ov.hidden,
      doneOverride: ov.doneOverride,
      titleOverride: ov.titleOverride,
      timeOverride: ov.timeOverride,
      groupOverride: ov.groupOverride,
      detailsOverride: ov.detailsOverride,
      overriddenFields: ov.overriddenFields,
      queueNotionDoesntApply: opts?.queueNotionDoesntApply === true,
      queueNotionRestore: opts?.queueNotionRestore === true,
      title: opts?.title,
    }),
  });
  return res.ok;
}

export async function pushReminderCheckToRemote(
  check: ReminderCheck,
  meta?: { title?: string; list?: string },
): Promise<boolean> {
  const res = await apiFetch("/api/reminders/check", {
    method: "POST",
    body: JSON.stringify({
      reminderId: check.reminderId,
      due: check.due,
      completed: check.completed,
      title: meta?.title,
      list: meta?.list,
    }),
  });
  return res.ok;
}

export async function flushDirtyChanges(local: RemindersLocalState): Promise<RemindersLocalState> {
  const next = structuredClone(local);
  let anySucceeded = false;

  for (const note of Object.values(next.notes)) {
    if (!note.dirty) continue;
    const r = await pushNoteToRemote(note);
    if (r.synced) {
      note.dirty = false;
      note.revision = r.revision ?? note.revision;
      note.syncedAt = r.updatedAt ?? new Date().toISOString();
      anySucceeded = true;
    }
  }

  for (const item of Object.values(next.manualItems)) {
    if (!item.dirty) continue;
    if (await pushManualItemToRemote(item)) {
      item.dirty = false;
      anySucceeded = true;
    }
  }

  for (const ov of Object.values(next.overrides)) {
    if (!ov.dirty) continue;
    if (await pushOverrideToRemote(ov, { queueNotionDoesntApply: ov.hidden })) {
      ov.dirty = false;
      anySucceeded = true;
    }
  }

  for (const rc of Object.values(next.reminderChecks)) {
    if (!rc.dirty) continue;
    if (await pushReminderCheckToRemote(rc)) {
      rc.dirty = false;
      anySucceeded = true;
    }
  }

  if (anySucceeded) {
    next.syncAvailable = true;
    next.lastSyncedAt = new Date().toISOString();
  }
  await saveLocalRemindersState(next);
  return next;
}

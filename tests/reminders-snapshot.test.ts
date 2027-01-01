import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { handleApiRequest, type D1Database, type D1PreparedStatement } from "../worker/index";
import { ACCESS } from "../worker/widget";
import { parseSnapshot } from "../src/validate";
import { mergeReminders, previewRemindersForToday } from "../src/reminders-ui";
import type { Snapshot } from "../src/types";
import {
  MAX_REMINDERS_SNAPSHOT_BYTES,
  parseStoredRemindersSnapshot,
  selectReminders,
  withSelectedReminders,
  type RemindersSnapshot,
} from "../src/reminders-snapshot";

let sqlite: DatabaseSync;
let db: D1Database;
const PATH = "/api/queue/reminders-snapshot";

function migrate(name: string) {
  sqlite.exec(readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8"));
}

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  for (const name of ["0001_reminders.sql", "0002_reminder_create.sql", "0003_reminders_snapshot.sql"]) migrate(name);
  class Statement implements D1PreparedStatement {
    values: unknown[] = [];
    constructor(readonly sql: string) {}
    bind(...values: unknown[]) { this.values = values; return this; }
    async first<T>() { return (sqlite.prepare(this.sql).get(...this.values as never[]) ?? null) as T | null; }
    async all<T>() { return { results: sqlite.prepare(this.sql).all(...this.values as never[]) as T[], success: true }; }
    async run() {
      const r = sqlite.prepare(this.sql).run(...this.values as never[]);
      return { success: true, meta: { changes: Number(r.changes) } };
    }
  }
  db = {
    prepare: (sql) => new Statement(sql),
    batch: async <T,>(stmts: D1PreparedStatement[]) => Promise.all(stmts.map((s) => s.run() as Promise<T>)),
  };
});
afterEach(() => {
  sqlite.close();
  vi.unstubAllGlobals();
});

function payload(updatedAt = "2027-03-18T08:00:00-07:00"): RemindersSnapshot {
  return {
    schemaVersion: 1,
    updatedAt,
    status: "ok",
    source: "apple-reminders",
    shoppingCount: 2,
    items: [{
      id: "r1", title: "Sample live reminder", list: "Reminders", due: "2027-03-18",
      allDay: true, repeat: null, completed: false, notes: "Sample note",
    }],
  };
}

async function api(method: string, body?: unknown, headers: Record<string, string> = {}, path = PATH) {
  const res = await worker.fetch(new Request("https://duo-hub.pages.dev" + path, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  }), { DB: db });
  return { status: res.status, data: await res.json() as Record<string, any>, headers: res.headers };
}

describe("live reminders snapshot API", () => {
  it("returns null before any upload, stores uploads and keeps only the latest", async () => {
    expect((await api("GET")).data).toEqual({ ok: true, remindersSnapshot: null });
    const service = { "CF-Access-Client-Id": ACCESS.boxSyncClientId, "Content-Type": "application/json" };
    const first = payload();
    first.items[0].createdAt = "2027-03-17T10:00:00Z";
    const put = await api("PUT", first, service);
    expect(put.status).toBe(200);
    expect(put.data.ok).toBe(true);
    expect(put.data.remindersSnapshot).toEqual({ ...first, receivedAt: expect.any(String) });
    expect(Number.isFinite(Date.parse(put.data.remindersSnapshot.receivedAt))).toBe(true);
    const get = await api("GET", undefined, service);
    expect(get.data).toEqual(put.data);
    expect(get.headers.get("Cache-Control")).toBe("no-store");

    const second = payload("2027-03-18T09:00:00-07:00");
    second.items = [];
    expect((await api("PUT", second, service)).status).toBe(200);
    expect((await api("GET")).data.remindersSnapshot.items).toEqual([]);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM reminders_snapshot").get()).toMatchObject({ n: 1 });
    expect((await api("GET", undefined, {}, "/api/state")).data.remindersSnapshot.updatedAt).toBe(second.updatedAt);

    const old = await api("PUT", first, service);
    expect(old.status).toBe(409);
    expect(old.data).toEqual({ ok: false, error: "stale_reminders_snapshot", currentUpdatedAt: second.updatedAt });
    expect((await api("GET")).data.remindersSnapshot.updatedAt).toBe(second.updatedAt);
  });

  it("rejects invalid data without replacing the stored snapshot", async () => {
    await api("PUT", payload());
    expect((await api("PUT", "{bad")).data.error).toBe("invalid_json");
    const cases: [unknown, string][] = [
      [[], "$"],
      [{ ...payload(), schemaVersion: 2 }, "schemaVersion"],
      [{ ...payload(), updatedAt: "yesterday" }, "updatedAt"],
      [{ ...payload(), updatedAt: "2027-02-30T08:00:00Z" }, "updatedAt"],
      [{ ...payload(), status: "bad" }, "status"],
      [{ ...payload(), shoppingCount: -1 }, "shoppingCount"],
      [{ ...payload(), items: "none" }, "items"],
      [{ ...payload(), unexpected: true }, "unexpected"],
      [{ ...payload(), items: [{ ...payload().items[0], completed: "no" }] }, "items[0].completed"],
      [{ ...payload(), items: [{ ...payload().items[0], due: "soon" }] }, "items[0].due"],
      [{ ...payload(), items: [{ ...payload().items[0], notes: 3 }] }, "items[0].notes"],
      [{ ...payload(), items: [payload().items[0], payload().items[0]] }, "items[1].id"],
    ];
    for (const [body, field] of cases) {
      const res = await api("PUT", JSON.stringify(body));
      expect(res.status, field).toBe(400);
      expect(res.data).toEqual({ ok: false, error: "invalid_reminders_snapshot", field });
    }
    expect((await api("GET")).data.remindersSnapshot.updatedAt).toBe(payload().updatedAt);
  });

  it("accepts exactly 256 KB and rejects larger bodies, including multibyte text", async () => {
    const base = JSON.stringify(payload());
    const exact = base + " ".repeat(MAX_REMINDERS_SNAPSHOT_BYTES - new TextEncoder().encode(base).length);
    expect((await api("PUT", exact)).status).toBe(200);
    const over = await api("PUT", exact + " ");
    expect(over.status).toBe(413);
    expect(over.data).toEqual({ ok: false, error: "payload_too_large", maxBytes: 262144 });
    const multi = payload();
    multi.items[0].notes = "é".repeat(140_000);
    expect((await api("PUT", multi)).status).toBe(413);
    expect((await api("PUT", payload(), { "Content-Length": "300000" })).status).toBe(413);
  });

  it("keeps service tokens within their routes and rejects cross-origin writes", async () => {
    expect((await api("GET", undefined, { "CF-Access-Client-Id": ACCESS.widgetClientId })).status).toBe(403);
    expect((await api("PUT", payload(), { "CF-Access-Client-Id": ACCESS.widgetClientId })).status).toBe(403);
    expect((await api("GET", undefined, { "CF-Access-Client-Id": ACCESS.boxSyncClientId }, "/api/state")).status).toBe(403);
    expect((await api("PUT", payload(), { Origin: "https://example.com" })).status).toBe(403);
    expect((await api("POST", payload())).status).toBe(405);
  });

  it("keeps the rest of the app state working if the migration is absent", async () => {
    sqlite.exec("DROP TABLE reminders_snapshot");
    const res = await handleApiRequest(new Request("https://duo-hub.pages.dev/api/state"), { DB: db });
    const data = await res.json() as Record<string, unknown>;
    expect(res.status).toBe(200);
    expect(data.remindersSnapshot).toBeNull();
    expect(data.ok).toBe(true);
  });
});

describe("choosing reminders", () => {
  const live = parseStoredRemindersSnapshot({ ...payload(), receivedAt: "2027-03-18T15:00:01.000Z" })!;

  it("prefers live reminders when they are newer or equal and falls back when missing or older", () => {
    const older = { status: "ok" as const, updatedAt: "2027-03-18T14:00:00Z", items: [] };
    const newer = { ...older, updatedAt: "2027-03-18T16:00:00Z" };
    expect(selectReminders(older, live)?.items[0].title).toBe("Sample live reminder");
    expect(selectReminders({ ...older, updatedAt: live.updatedAt }, live)?.items).toHaveLength(1);
    expect(selectReminders(newer, live)).toBe(newer);
    expect(selectReminders(older, null)).toBe(older);
    expect(selectReminders(undefined, live)?.shoppingCount).toBe(2);
    expect(selectReminders(undefined, null)).toBeUndefined();
  });

  it("updates the list and Today preview and restores the base snapshot", () => {
    const raw = JSON.parse(readFileSync(new URL("../sample-snapshot.json", import.meta.url), "utf8"));
    const base = parseSnapshot(raw).snapshot as Snapshot;
    base.today.date = "2027-03-18";
    base.reminders = { status: "ok", updatedAt: "2027-03-18T14:00:00Z", items: [] };
    base.freshness = { ...base.freshness, reminders: base.reminders.updatedAt };
    const local = { notes: {}, manualItems: {}, overrides: {}, reminderChecks: {}, lastSyncedAt: null, syncAvailable: true };
    const next = withSelectedReminders(base, base.reminders, base.freshness?.reminders, live);
    expect(mergeReminders(next, local).todayItems.map((i) => i.title)).toContain("Sample live reminder");
    expect(previewRemindersForToday(next, local).map((i) => i.title)).toContain("Sample live reminder");
    expect(next.freshness?.reminders).toBe(live.updatedAt);
    expect(next.reminders?.items[0]).not.toHaveProperty("notes");
    const restored = withSelectedReminders(next, base.reminders, base.freshness?.reminders, null);
    expect(restored.reminders).toEqual(base.reminders);
    expect(restored.freshness?.reminders).toBe(base.freshness?.reminders);
  });
});

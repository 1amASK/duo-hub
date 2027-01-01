import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleApiRequest, type D1Database, type D1PreparedStatement } from "../worker/index";
import { parseSnapshot } from "../src/validate";
import { mergeReminders, previewRemindersForToday, todaysRemindersCardHtml, type RemindersUiState } from "../src/reminders-ui";
import type { RemindersLocalState } from "../src/reminders-store";
import type { AppleReminderItem, Snapshot } from "../src/types";
import { editCreation, matchCreatedReminders, newCreation, reminderDue, removeCreation, syncCreatedReminders, type CreatedReminder } from "../src/created-reminders";
import { glanceBullets, glanceListHtml } from "../src/glance";
import { moneyInsights } from "../src/analysis";
import sampleRaw from "../sample-snapshot.json";

let sqlite: DatabaseSync;
let db: D1Database;

function adapter(sqlDb: DatabaseSync): D1Database {
  class Statement implements D1PreparedStatement {
    values: unknown[] = [];
    constructor(readonly sql: string) {}
    bind(...values: unknown[]): D1PreparedStatement {
      this.values = values;
      return this;
    }
    async first<T>(): Promise<T | null> {
      return (sqlDb.prepare(this.sql).get(...this.values as never[]) ?? null) as T | null;
    }
    async all<T>() {
      return { results: sqlDb.prepare(this.sql).all(...this.values as never[]) as T[], success: true };
    }
    async run() {
      const r = sqlDb.prepare(this.sql).run(...this.values as never[]);
      return { success: true, meta: { changes: Number(r.changes) } };
    }
  }
  return {
    prepare: (sql) => new Statement(sql),
    async batch<T>(stmts: D1PreparedStatement[]): Promise<T[]> {
      sqlDb.exec("BEGIN");
      try {
        const out: T[] = [];
        for (const s of stmts) out.push(await s.run() as T);
        sqlDb.exec("COMMIT");
        return out;
      } catch (e) {
        sqlDb.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

const now = new Date("2027-03-18T13:10:00.000Z");
const ui: RemindersUiState = {
  selectedDay: "2027-03-18", selectedReminderId: null, shoppingOpen: false, upcomingOpen: false,
  swipedRowId: null, form: null, toast: null,
};

function local(): RemindersLocalState {
  return { notes: {}, manualItems: {}, overrides: {}, reminderChecks: {}, createdReminders: {}, lastSyncedAt: null, syncAvailable: true };
}

function snapshot(items?: AppleReminderItem[]): Snapshot {
  const s = structuredClone(parseSnapshot(sampleRaw).snapshot as Snapshot);
  if (items) s.reminders = { status: "ok", items, shoppingCount: 7 };
  return s;
}

async function api(path: string, method = "GET", body?: unknown) {
  const res = await handleApiRequest(new Request("https://duo-hub.pages.dev" + path, {
    method,
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), { DB: db });
  return { status: res.status, data: await res.json() as Record<string, any> };
}

async function put(c: CreatedReminder) {
  return api("/api/reminders/created/" + c.clientId, c.deletedAt ? "DELETE" : "PUT",
    c.deletedAt
      ? { revision: c.revision, mutationId: c.mutationId }
      : { title: c.title, list: c.list, due: c.due, allDay: c.allDay, notes: c.notes, revision: c.revision, mutationId: c.mutationId });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync(new URL("../migrations/0001_reminders.sql", import.meta.url), "utf8"));
  sqlite.exec("INSERT INTO sync_outbox (id,kind,target_id,payload,created_at,updated_at) VALUES ('old','notion_hide','x','{}','2027-03-01','2027-03-01')");
  sqlite.exec(readFileSync(new URL("../migrations/0002_reminder_create.sql", import.meta.url), "utf8"));
  db = adapter(sqlite);
});

afterEach(() => {
  sqlite.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("creating Apple reminders", () => {
  it("creates an all-day reminder for today in Reminders and returns it in the reminders queue", async () => {
    const c = newCreation("  Call home  ", "", " After lunch ");
    expect(c).toMatchObject({ title: "Call home", list: "Reminders", due: "2027-03-18", allDay: true, notes: "After lunch", dirty: true });
    const res = await put(c);
    expect(res.status).toBe(200);
    const queue = await api("/api/queue/pending?kind=reminders");
    expect(queue.data.items).toHaveLength(1);
    expect(queue.data.items[0]).toMatchObject({
      kind: "reminder_create",
      targetId: c.clientId,
      payload: { title: "Call home", list: "Reminders", due: "2027-03-18", allDay: true, notes: "After lunch", clientId: c.clientId },
    });
    expect(sqlite.prepare("SELECT id FROM sync_outbox WHERE id='old'").get()).toBeTruthy();
    const state = await api("/api/state");
    expect(state.data.createdReminders[0].title).toBe("Call home");
    expect((await put(c)).status).toBe(200);
    expect((await api("/api/queue/pending?kind=reminders")).data.items).toHaveLength(1);
  });

  it("uses Pacific time for optional times in winter and summer and rejects invalid input", async () => {
    expect(reminderDue("2027-01-01", "09:30")).toBe("2027-01-01T09:30:00-08:00");
    expect(reminderDue("2027-03-18", "14:00")).toBe("2027-03-18T14:00:00-07:00");
    const c = newCreation("Timed", "14:00", "");
    expect((await put(c)).data.reminder).toMatchObject({ allDay: false, due: "2027-03-18T14:00:00-07:00", notes: null });
    const bad = await put({ ...c, clientId: "bad", title: " " });
    expect(bad.status).toBe(400);
    expect(() => newCreation("", "", "")).toThrow();
  });

  it("cancels the previous queue row on edit and removal", async () => {
    const c = newCreation("Original", "", "");
    await put(c);
    const firstQueue = (await api("/api/queue/pending?kind=reminders")).data.items[0].id;
    vi.setSystemTime(new Date(now.getTime() + 1000));
    const edited = editCreation(c, "Edited", "10:15", "Changed")!;
    expect((await put(edited)).status).toBe(200);
    expect(sqlite.prepare("SELECT state FROM sync_outbox WHERE id=?").get(firstQueue)).toMatchObject({ state: "cancelled" });
    const pending = (await api("/api/queue/pending?kind=reminders")).data.items;
    expect(pending).toHaveLength(1);
    expect(pending[0].payload).toMatchObject({ title: "Edited", due: "2027-03-18T10:15:00-07:00", notes: "Changed" });

    const removed = removeCreation(edited)!;
    expect((await put(removed)).status).toBe(200);
    expect((await api("/api/queue/pending?kind=reminders")).data.items).toHaveLength(0);
    expect(sqlite.prepare("SELECT state FROM sync_outbox WHERE id=?").get(pending[0].id)).toMatchObject({ state: "cancelled" });

    // A delayed original request cannot recreate a removed reminder.
    expect((await put(c)).status).toBe(409);
    expect((await api("/api/queue/ack", "POST", { ids: [firstQueue] })).status).toBe(409);
  });

  it("records a tombstone when an offline reminder is removed before its first upload", async () => {
    const c = newCreation("Offline", "", "");
    expect((await put(removeCreation(c)!)).status).toBe(200);
    expect((await put(c)).status).toBe(409);
    expect((await api("/api/queue/pending?kind=reminders")).data.items).toHaveLength(0);
  });

  it("records the Apple id on acknowledgement and refuses later edits", async () => {
    const a = newCreation("First", "", "");
    const b = newCreation("Second", "", "");
    await put(a);
    await put(b);
    const items = (await api("/api/queue/pending?kind=reminders")).data.items;
    const qa = items.find((i: any) => i.targetId === a.clientId).id;
    const qb = items.find((i: any) => i.targetId === b.clientId).id;
    expect((await api("/api/queue/ack", "POST", { ids: [qa, qb], appleId: "x" })).status).toBe(400);
    const ack = await api("/api/queue/ack", "POST", { ids: [qa], state: "applied", appleId: "apple-1" });
    expect(ack.status).toBe(200);
    expect(ack.data).toMatchObject({ ok: true, state: "applied", appleId: "apple-1" });
    const conflict = await put(editCreation(a, "Too late", "", "")!);
    expect(conflict.status).toBe(409);
    expect(conflict.data.reminder.appleId).toBe("apple-1");
    const batch = await api("/api/queue/ack", "POST", { ids: [qb], appleIds: { [qb]: "apple-2" } });
    expect(batch.status).toBe(200);
    const state = await api("/api/state");
    expect(state.data.createdReminders.map((c: CreatedReminder) => c.appleId).sort()).toEqual(["apple-1", "apple-2"]);
  });

  it("deduplicates by exact Apple id or by title, list, and creation time", () => {
    const c: CreatedReminder = { ...newCreation("Call home", "", ""), dirty: false, queueCreatedAt: now.toISOString() };
    const apple = (id: string, extra: Partial<AppleReminderItem> = {}): AppleReminderItem => ({
      id, title: "Call home", list: "Reminders", due: "2027-03-18", allDay: true, createdAt: "2027-03-18T13:11:00Z", ...extra,
    });
    expect(matchCreatedReminders({ [c.clientId]: c }, [apple("old", { createdAt: "2027-03-18T13:09:00Z" })]).size).toBe(0);
    expect(matchCreatedReminders({ [c.clientId]: c }, [apple("unknown", { createdAt: null })]).size).toBe(0);
    expect(matchCreatedReminders({ [c.clientId]: c }, [apple("work", { list: "Work" })]).size).toBe(0);

    const l = local();
    l.createdReminders![c.clientId] = c;
    expect(mergeReminders(snapshot([apple("new")]), l).todayItems.map((r) => r.id)).toEqual(["new"]);

    l.createdReminders![c.clientId] = { ...c, appleId: "exact", status: "applied" };
    expect(mergeReminders(snapshot([apple("exact", { title: "Renamed in Apple" })]), l).todayItems.map((r) => r.id)).toEqual(["exact"]);
    expect(matchCreatedReminders(l.createdReminders, [apple("different")]).size).toBe(0);

    const parsed = parseSnapshot({ ...sampleRaw, reminders: { items: [apple("new")] } });
    expect(parsed.snapshot?.reminders?.items[0].createdAt).toBe("2027-03-18T13:11:00Z");
  });

  it("keeps offline creations dirty and uploads them on retry", async () => {
    const state = local();
    const c = newCreation("Retry me", "", "");
    state.createdReminders![c.clientId] = c;
    const save = async () => undefined;
    vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
    await syncCreatedReminders(() => state, save);
    expect(state.createdReminders![c.clientId].dirty).toBe(true);
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => handleApiRequest(new Request("https://duo-hub.pages.dev" + path, init), { DB: db }));
    await syncCreatedReminders(() => state, save, true);
    expect(state.createdReminders![c.clientId]).toMatchObject({ dirty: false, status: "pending", title: "Retry me" });
    expect((await api("/api/queue/pending?kind=reminders")).data.items).toHaveLength(1);
  });
});

describe("Today reminders filtering", () => {
  const items: AppleReminderItem[] = [
    { id: "overdue", title: "Overdue work", list: "Work", due: "2027-03-17", allDay: true },
    { id: "timed", title: "Timed today", list: "Shopping", due: "2027-03-18T23:00:00-07:00", allDay: false },
    { id: "allday", title: "All day today", list: "Life", due: "2027-03-18", allDay: true },
    { id: "done", title: "Completed today", list: "Work", due: "2027-03-18", completed: true },
    { id: "future", title: "Future", list: "Life", due: "2027-03-19" },
    { id: "shop", title: "Undated shopping", list: "Shopping", due: null },
    { id: "undated", title: "Undated other", list: "Reminders", due: null },
  ];

  it("shows only incomplete reminders due today or overdue in both views", () => {
    const s = snapshot(items);
    const l = local();
    expect(mergeReminders(s, l).todayItems.map((r) => r.id)).toEqual(["overdue", "allday", "timed"]);
    expect(previewRemindersForToday(s, l).map((r) => r.title)).toEqual(["Overdue work", "All day today", "Timed today"]);
    const html = todaysRemindersCardHtml(s, l, ui);
    expect(html).not.toMatch(/Shopping ·|Upcoming ·|Future|Undated shopping|Completed today/);
  });

  it("does not fill an empty preview with future, undated, or legacy reminders", () => {
    const s = snapshot(items.filter((i) => ["future", "shop", "undated", "done"].includes(i.id)));
    expect(previewRemindersForToday(s, local())).toEqual([]);
    expect(todaysRemindersCardHtml(s, local(), ui)).toContain("No reminders due today or overdue.");
  });

  it("shows new reminders due today and undated ones only while pending", () => {
    const l = local();
    const today = newCreation("New today", "", "");
    const undated = { ...newCreation("New undated", "", ""), due: null };
    const appliedUndated = { ...newCreation("Applied undated", "", ""), due: null, status: "applied" as const };
    const future = { ...newCreation("New future", "", ""), due: "2027-03-20" };
    for (const c of [today, undated, appliedUndated, future]) l.createdReminders![c.clientId] = c;
    expect(mergeReminders(snapshot([]), l).todayItems.map((r) => r.title).sort()).toEqual(["New today", "New undated"]);
  });
});

describe("Today At A Glance bullets", () => {
  it("turns the morning brief into short separate sentences", () => {
    const s = snapshot();
    delete s.today.glanceItems;
    s.today.glance = 'Day off. Sample Strength is 05:40–06:25, and study is 14:00–15:30 for the overdue sample module and the next sample module. No calendar events today; tomorrow is an all-day “Team event.” The Sample Bank card payment is due Jan 1 (minimum $0), and a $12.34 payment is already pending.';
    expect(glanceBullets(s)).toEqual([
      "Sample Strength from 5:40 to 6:25 AM.",
      "Study from 2 to 3:30 PM.",
      "No calendar events today.",
      "Tomorrow has an all-day event: “Team event.”",
      "The Sample Bank card payment is due Jan 1.",
      "A $12.34 payment is already pending.",
    ]);
  });

  it("limits output to six bullets and supplies context when the brief is short", () => {
    const s = snapshot();
    delete s.today.glanceItems;
    s.today.glance = "One thing. Two thing. Three thing. Four thing. Five thing. Six thing. Seven thing.";
    expect(glanceBullets(s)).toHaveLength(6);
    s.today.glance = "Quiet day today.";
    const short = glanceBullets(s);
    expect(short.length).toBeGreaterThanOrEqual(3);
    expect(short.length).toBeLessThanOrEqual(6);
    s.today.glance = "";
    expect(glanceBullets(s)).toEqual([]);
  });

  it("uses the same row markup as Money analysis and escapes data", () => {
    const s = snapshot();
    delete s.today.glanceItems;
    s.today.glance = "Bring <b>books</b>. Study at 13:00. Rest at 17:00.";
    const html = glanceListHtml(s);
    expect(html).toContain('<li class="insight plain"><div class="body">Bring &lt;b&gt;books&lt;/b&gt;.</div></li>');
    expect(moneyInsights(s).length).toBeGreaterThan(0);
  });
});

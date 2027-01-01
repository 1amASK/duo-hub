import { describe, expect, it } from "vitest";
import { parseSnapshot } from "../src/validate";
import {
  mergeReminders,
  mergeWorkAgenda,
  previewRemindersForToday,
} from "../src/reminders-ui";
import { handleApiRequest } from "../worker/index";
import sampleRaw from "../sample-snapshot.json";
import type { Snapshot } from "../src/types";
import type { RemindersLocalState } from "../src/reminders-store";

function emptyLocal(): RemindersLocalState {
  return {
    notes: {},
    manualItems: {},
    overrides: {},
    reminderChecks: {},
    lastSyncedAt: null,
    syncAvailable: true,
  };
}

describe("Reminders & Work schema validation", () => {
  it("validates sample-snapshot.json including reminders and work sections", () => {
    const res = parseSnapshot(sampleRaw);
    expect(res.issues).toEqual([]);
    expect(res.snapshot?.reminders?.items.length).toBeGreaterThan(0);
    expect(res.snapshot?.work?.items.length).toBeGreaterThan(0);
  });

  it("keeps snapshots without reminders/work valid for backward compatibility", () => {
    const clone = structuredClone(sampleRaw) as Record<string, unknown>;
    delete clone.reminders;
    delete clone.work;
    const res = parseSnapshot(clone);
    expect(res.issues).toEqual([]);
    expect(res.snapshot?.reminders).toBeUndefined();
    expect(res.snapshot?.work).toBeUndefined();
  });
});

describe("Reminders merge & Today preview", () => {
  const res = parseSnapshot(sampleRaw);
  const snap = res.snapshot as Snapshot;

  it("splits today/overdue, upcoming, and shopping items and respects local check-offs", () => {
    const local = emptyLocal();
    const merged = mergeReminders(snap, local);
    expect(merged.todayItems.length).toBeGreaterThan(0);
    expect(merged.upcomingItems.length).toBeGreaterThan(0);

    const firstId = merged.todayItems[0].id;
    local.reminderChecks[firstId] = {
      reminderId: firstId,
      due: null,
      completed: true,
      updatedAt: "2027-01-01T17:00:00Z",
      dirty: true,
    };
    const merged2 = mergeReminders(snap, local);
    expect(merged2.allItems.find((r) => r.id === firstId)?.completed).toBe(true);
  });

  it("returns at most 3 incomplete reminders for Today preview", () => {
    const local = emptyLocal();
    const preview = previewRemindersForToday(snap, local);
    expect(preview.length).toBe(3);
    expect(preview[0].title.length).toBeGreaterThan(0);
  });

  it("merges manual agenda items, edits, and hidden overrides", () => {
    const local = emptyLocal();
    const baseItems = mergeWorkAgenda(snap, local, snap.today.date);
    const first = baseItems[0];
    local.overrides[first.id] = {
      sourceId: first.id,
      notionPageId: first.notionPageId ?? null,
      titleOverride: null,
      groupOverride: null,
      timeOverride: null,
      detailsOverride: null,
      doneOverride: null,
      hidden: true,
      overriddenFields: [],
      revision: 1,
      updatedAt: "2027-01-01T10:00:00Z",
      dirty: true,
    };
    local.manualItems["manual-1"] = {
      id: "manual-1",
      day: snap.today.date,
      title: "Check gear locker",
      group: "your_tasks",
      time: null,
      details: "Before formation",
      completed: false,
      deletedAt: null,
      revision: 1,
      updatedAt: "2027-01-01T09:00:00Z",
      dirty: true,
    };
    const next = mergeWorkAgenda(snap, local, snap.today.date);
    expect(next.find((x) => x.id === first.id)).toBeUndefined();
    const manual = next.find((x) => x.id === "manual-1");
    expect(manual?.source).toBe("manual");
    expect(manual?.title).toBe("Check gear locker");
  });
});

describe("Worker API endpoints", () => {
  it("returns 503 d1_not_bound when DB binding is absent", async () => {
    const health = await handleApiRequest(new Request("https://duo-hub.pages.dev/api/health"), {});
    expect(health.status).toBe(200);
    const hJson = (await health.json()) as { ok: boolean; d1Bound: boolean };
    expect(hJson.ok).toBe(true);
    expect(hJson.d1Bound).toBe(false);

    const st = await handleApiRequest(new Request("https://duo-hub.pages.dev/api/state"), {});
    expect(st.status).toBe(503);
    const sJson = (await st.json()) as { error: string };
    expect(sJson.error).toBe("d1_not_bound");
  });

  it("handles queue pending + ack and note photo cap of 10 with a mock D1", async () => {
    const outbox: Array<Record<string, unknown>> = [
      {
        id: "q-1",
        kind: "notion_hide",
        target_id: "notion-page-1",
        payload_json: JSON.stringify({ sourceId: "w-1", notionPageId: "notion-page-1", title: "Test" }),
        state: "pending",
        created_at: "2027-01-01T00:00:00Z",
      },
      {
        id: "q-2",
        kind: "reminder_complete",
        target_id: "rem-1",
        payload_json: JSON.stringify({ reminderId: "rem-1", title: "Pay Credit Card", completed: true }),
        state: "pending",
        created_at: "2027-01-01T00:01:00Z",
      },
    ];
    const mockDb: any = {
      prepare(sql: string) {
        let bound: unknown[] = [];
        return {
          bind(...args: unknown[]) {
            bound = args;
            return this;
          },
          async first() {
            return null;
          },
          async all() {
            if (sql.includes("FROM sync_outbox")) {
              const filtered = outbox.filter((r) => {
                if (r.state !== "pending") return false;
                if (sql.includes("notion_hide")) return r.kind === "notion_hide" || r.kind === "notion_restore";
                if (sql.includes("reminder_complete")) return r.kind === "reminder_complete" || r.kind === "reminder_uncomplete";
                return true;
              });
              return { results: filtered, success: true };
            }
            return { results: [], success: true };
          },
          async run() {
            if (sql.includes("UPDATE sync_outbox")) {
              const nextState = bound[0];
              for (const row of outbox) {
                if (bound.includes(row.id)) row.state = nextState;
              }
            }
            return { success: true };
          },
        };
      },
      async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
        const res = [];
        for (const s of stmts) res.push(await s.run());
        return res;
      },
    };

    // Photo cap of 10
    const eleven = Array.from({ length: 11 }, (_, i) => ({
      id: `p-${i}`,
      mime: "image/jpeg",
      dataBase64: "AA==",
      width: 10,
      height: 10,
      createdAt: "2027-01-01T00:00:00Z",
    }));
    const capRes = await handleApiRequest(
      new Request("https://duo-hub.pages.dev/api/notes/2027-01-01", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: "hi", photos: eleven }),
      }),
      { DB: mockDb },
    );
    expect(capRes.status).toBe(400);

    // Pending queue filter
    const pendNotion = await handleApiRequest(
      new Request("https://duo-hub.pages.dev/api/queue/pending?kind=notion"),
      { DB: mockDb },
    );
    const pnJson = (await pendNotion.json()) as { items: Array<{ id: string; kind: string }> };
    expect(pnJson.items.length).toBe(1);
    expect(pnJson.items[0].kind).toBe("notion_hide");

    // Ack item q-1
    const ackRes = await handleApiRequest(
      new Request("https://duo-hub.pages.dev/api/queue/ack", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: ["q-1"], state: "applied" }),
      }),
      { DB: mockDb },
    );
    expect(ackRes.status).toBe(200);
    const pendAfter = await handleApiRequest(
      new Request("https://duo-hub.pages.dev/api/queue/pending?kind=all"),
      { DB: mockDb },
    );
    const paJson = (await pendAfter.json()) as { items: Array<{ id: string }> };
    expect(paJson.items.map((x) => x.id)).toEqual(["q-2"]);
  });
});

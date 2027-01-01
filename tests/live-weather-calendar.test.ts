import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { handleApiRequest, type D1Database, type D1PreparedStatement } from "../worker/index";
import { ACCESS, handleWidget } from "../worker/widget";
import { parseSnapshot } from "../src/validate";
import { glanceBullets, glanceDetailHtml } from "../src/glance";
import type { Snapshot } from "../src/types";
import {
  CALENDAR_SNAPSHOT_PATH, MAX_CALENDAR_SNAPSHOT_BYTES, eventsOnDay, selectCalendar,
  validateCalendarSnapshot, withCalendar, type CalendarSnapshot,
} from "../src/calendar-snapshot";
import {
  WEATHER_URL, WEATHER_CACHE_MS, fetchLiveWeather, weatherCacheValid, weatherCondition,
  fallbackWeatherSummary, weatherUpdatedLabel,
} from "../src/live-weather";

let sqlite: DatabaseSync;
let db: D1Database;
const PATH = "/api/queue/calendar-snapshot";

function migrate(name: string) {
  sqlite.exec(readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8"));
}

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:");
  for (const name of ["0001_reminders.sql", "0002_reminder_create.sql", "0003_reminders_snapshot.sql", "0004_calendar_snapshot.sql"]) migrate(name);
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

async function api(method: string, body?: unknown, headers: Record<string, string> = {}, path = PATH) {
  const res = await worker.fetch(new Request("https://duo-hub.pages.dev" + path, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  }), { DB: db });
  return { status: res.status, data: await res.json() as Record<string, any>, headers: res.headers };
}


function payload(updatedAt = "2027-03-18T08:00:00-07:00"): CalendarSnapshot {
  return {
    schemaVersion: 1, updatedAt, source: "apple-calendar",
    events: [
      { id: "e1", title: "Sample appointment", calendar: "Home", start: "2027-03-18T17:00:00Z", end: "2027-03-18T18:30:00Z", allDay: false, location: "Sample clinic", notes: "Bring sample card." },
      { id: "e2", title: "Sample holiday", calendar: "Work", start: "2027-03-19", end: "2027-03-20", allDay: true, location: null, notes: null },
    ],
  };
}

function sample(): Snapshot {
  const raw = JSON.parse(readFileSync(new URL("../sample-snapshot.json", import.meta.url), "utf8"));
  raw.today.glance = "Sample Strength is 05:40–06:25. No calendar events today; tomorrow is an all-day “Old event.” The sample bill is due Friday.";
  raw.today.glanceItems = [
    { id: "glance-1", short: "Sample Strength from 5:40 to 6:25 AM.", kind: "workout", detail: {} },
    { id: "glance-2", short: "No calendar events today.", kind: "calendar", detail: { events: [{ title: "No calendar events today", when: "Today" }] } },
    { id: "glance-3", short: "Tomorrow has an all-day event: “Old event.”", kind: "calendar", detail: { events: [{ title: "Old event", when: "Tomorrow · All Day" }] } },
  ];
  return parseSnapshot(raw).snapshot as Snapshot;
}

describe("live calendar snapshot API", () => {
  it("stores the latest calendar and returns it through the endpoint and app state", async () => {
    const service = { "CF-Access-Client-Id": ACCESS.boxSyncClientId };
    expect((await api("GET", undefined, service)).data).toEqual({ ok: true, calendarSnapshot: null });
    const first = payload();
    const put = await api("PUT", first, service);
    expect(put.status).toBe(200);
    expect(put.data).toEqual({ ok: true, calendarSnapshot: { ...first, receivedAt: expect.any(String) } });
    expect((await api("GET")).data).toEqual(put.data);
    expect((await api("GET", undefined, {}, "/api/state")).data.calendarSnapshot).toEqual(put.data.calendarSnapshot);
    const second = { ...payload("2027-03-18T09:00:00-07:00"), events: [] };
    expect((await api("PUT", second)).status).toBe(200);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM calendar_snapshot").get()).toMatchObject({ n: 1 });
    const old = await api("PUT", first);
    expect(old.status).toBe(409);
    expect(old.data).toEqual({ ok: false, error: "stale_calendar_snapshot", currentUpdatedAt: second.updatedAt });
  });

  it("validates requests and keeps service credentials scoped", async () => {
    expect((await api("PUT", "{bad")).data).toEqual({ ok: false, error: "invalid_json" });
    const e = payload().events[0];
    const cases: [unknown, string][] = [
      [[], "$"],
      [{ ...payload(), source: "other" }, "source"],
      [{ ...payload(), updatedAt: "bad" }, "updatedAt"],
      [{ ...payload(), events: "none" }, "events"],
      [{ ...payload(), events: [{ ...e, start: "2027-03-18T10:00:00" }] }, "events[0].start"],
      [{ ...payload(), events: [{ ...e, end: "2027-03-18T16:00:00Z" }] }, "events[0].end"],
      [{ ...payload(), events: [{ ...e, allDay: true, start: "2027-02-30" }] }, "events[0].start"],
      [{ ...payload(), events: [{ ...e, location: 4 }] }, "events[0].location"],
      [{ ...payload(), events: [e, e] }, "events[1].id"],
      [{ ...payload(), extra: true }, "extra"],
    ];
    for (const [body, field] of cases) {
      const res = await api("PUT", body);
      expect(res.status, field).toBe(400);
      expect(res.data).toEqual({ ok: false, error: "invalid_calendar_snapshot", field });
    }
    const base = JSON.stringify(payload());
    const exact = base + " ".repeat(MAX_CALENDAR_SNAPSHOT_BYTES - new TextEncoder().encode(base).length);
    expect((await api("PUT", exact)).status).toBe(200);
    expect((await api("PUT", exact + " ")).status).toBe(413);
    expect((await api("POST")).status).toBe(405);
    expect((await api("PUT", payload(), { Origin: "https://example.com" })).status).toBe(403);
    expect((await api("GET", undefined, { "CF-Access-Client-Id": ACCESS.widgetClientId }, CALENDAR_SNAPSHOT_PATH)).status).toBe(403);
    sqlite.exec("DROP TABLE calendar_snapshot");
    const res = await handleApiRequest(new Request("https://duo-hub.pages.dev/api/state"), { DB: db });
    expect(res.status).toBe(200);
    expect((await res.json() as Record<string, unknown>).calendarSnapshot).toBeNull();
  });
});

describe("calendar rendering data", () => {
  it("replaces old calendar bullets and preserves other brief content", () => {
    const base = sample();
    const live = payload();
    expect(selectCalendar(base, live)).toEqual(live);
    const next = withCalendar(base, live);
    expect(glanceBullets(next)).toEqual([
      "Sample Strength from 5:40 to 6:25 AM.",
      "Today from 10 to 11:30 AM: “Sample appointment”.",
      "Tomorrow has an all-day event: “Sample holiday”.",
    ]);
    expect(next.today.glance).toContain("The sample bill is due Friday.");
    expect(next.today.glance).not.toContain("Old event");
    expect(glanceDetailHtml(next)).toContain("Sample clinic · Bring sample card.");
    expect(parseSnapshot(JSON.parse(JSON.stringify(next))).snapshot?.today.calendar).toEqual(live);
    expect(selectCalendar(base, null)).toBeUndefined();
    expect(selectCalendar(base, payload("2027-03-18T04:00:00-07:00"))).toBeUndefined();
    expect(selectCalendar(next, payload("2027-03-18T07:00:00-07:00"))).toEqual(live);
  });

  it("uses Pacific days, exclusive all-day ends, and the empty-day message", () => {
    const cal = payload();
    cal.events = [
      { ...cal.events[0], id: "late", start: "2027-03-19T06:00:00Z", end: "2027-03-19T07:00:00Z" },
      { ...cal.events[1], id: "multi", start: "2027-03-18", end: "2027-03-20" },
      { ...cal.events[0], id: "overnight", start: "2027-03-18T23:00:00-07:00", end: "2027-03-19T01:00:00-07:00" },
    ];
    expect(validateCalendarSnapshot(cal).ok).toBe(true);
    expect(eventsOnDay(cal, "2027-03-18").map((e) => e.id)).toEqual(["multi", "late", "overnight"]);
    expect(eventsOnDay(cal, "2027-03-19").map((e) => e.id)).toEqual(["multi", "overnight"]);
    expect(eventsOnDay(cal, "2027-03-20")).toEqual([]);
    expect(glanceBullets(withCalendar(sample(), { ...cal, events: [] }))).toEqual([
      "Sample Strength from 5:40 to 6:25 AM.", "No calendar events today.",
    ]);
  });
});

describe("live weather", () => {
  const forecast = {
    current: { temperature_2m: 61.6, weather_code: 2 },
    daily: { time: ["2027-03-18"], temperature_2m_max: [70.2], temperature_2m_min: [48.4], weather_code: [2] },
  };
  afterEach(() => vi.useRealTimers());

  it("fetches current conditions and today's high and low", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-03-18T15:05:00Z"));
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(forecast), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const w = await fetchLiveWeather();
    expect(fetchMock.mock.calls[0]).toBeDefined();
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(WEATHER_URL);
    expect(w).toMatchObject({ temperature: 61.6, code: 2, high: 70.2, low: 48.4, date: "2027-03-18" });
    expect(weatherUpdatedLabel(w).replace(/\s/g, " ")).toBe("Updated 8:05 AM");
    expect(weatherCacheValid(w, w.fetchedAt + WEATHER_CACHE_MS - 1)).toBe(true);
    expect(weatherCacheValid(w, w.fetchedAt + WEATHER_CACHE_MS)).toBe(false);
    expect(weatherCondition(0)).toEqual({ text: "Clear", icon: "☀" });
    expect(weatherCondition(63).text).toBe("Rain");
    expect(weatherCondition(95).text).toBe("Thunderstorms");
    expect(fallbackWeatherSummary("Mostly cloudy")).toBe("Mostly cloudy (from the 7 AM brief)");
    expect(fallbackWeatherSummary("Partly sunny (from the 7 AM brief)")).toBe("Partly sunny (from the 7 AM brief)");
  });

  it("rejects failed or incomplete weather responses", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 503 })));
    await expect(fetchLiveWeather()).rejects.toThrow();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ current: {} }), { status: 200 })));
    await expect(fetchLiveWeather()).rejects.toThrow();
  });

  it("does not fetch weather for an unauthorized widget request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const res = await handleWidget(new Request("https://duo-hub.pages.dev/api/widget.json"), {
      ASSETS: { fetch: async () => new Response("{}") },
    });
    expect(res.status).not.toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

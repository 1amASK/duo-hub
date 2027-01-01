import { handleCalendarSnapshot, readCalendarSnapshotForState } from "./calendar-snapshot";
import { CALENDAR_SNAPSHOT_PATH } from "../src/calendar-snapshot";
import { handleCreatedReminder, listCreatedReminders } from "./created-reminders";
import { handleRemindersSnapshot, readRemindersSnapshotForState } from "./reminders-snapshot";
import { REMINDERS_SNAPSHOT_PATH } from "../src/reminders-snapshot";
import { denyScopedCredentialElsewhere, handleWidget, WIDGET_PATH, type WidgetEnv } from "./widget";

// Cloudflare Pages Advanced Mode Worker (_worker.js) for Duo Hub /api/*
// All /api/* routes are gated by Cloudflare Access (plus same-origin check on writes).

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }>;
  run(): Promise<{ success: boolean; meta?: { changes?: number } }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<T[]>;
}

export interface Env extends WidgetEnv {
  DB?: D1Database;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  ALLOWED_EMAIL?: string;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const GROUPS = new Set(["your_tasks", "track", "general", "maybe"]);
const MAX_PHOTOS = 10;
const MAX_PHOTO_CHARS = 1_500_000;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function nowIso(): string {
  return new Date().toISOString();
}

function checkSameOrigin(request: Request): Response | null {
  if (request.method === "GET" || request.method === "HEAD") return null;
  const origin = request.headers.get("origin");
  if (!origin) return null; // Non-browser service-token calls have no Origin header
  const reqOrigin = new URL(request.url).origin;
  if (origin !== reqOrigin) {
    return json({ ok: false, error: "forbidden_origin" }, 403);
  }
  return null;
}

function checkAccessHeader(request: Request, env: Env): Response | null {
  const allowed = env.ALLOWED_EMAIL;
  if (!allowed) return null;
  const email = request.headers.get("cf-access-authenticated-user-email");
  const serviceClient = request.headers.get("cf-access-client-id");
  if (serviceClient) return null;
  if (email && email.toLowerCase() !== allowed.toLowerCase()) {
    return json({ ok: false, error: "forbidden_user" }, 403);
  }
  return null;
}

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const val = await request.json();
    return val && typeof val === "object" && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function handleApiRequest(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  const originErr = checkSameOrigin(request);
  if (originErr) return originErr;
  const accessErr = checkAccessHeader(request, env);
  if (accessErr) return accessErr;

  if (path === "/api/health" && method === "GET") {
    return json({ ok: true, d1Bound: Boolean(env.DB), timestamp: nowIso() });
  }

  const db = env.DB;
  if (!db) {
    return json(
      {
        ok: false,
        error: "d1_not_bound",
        message: "Cloudflare D1 binding DB is not configured yet.",
      },
      503,
    );
  }

  // GET /api/state
  if (path === "/api/state" && method === "GET") {
    const [notesRes, photosCountRes, manualRes, overridesRes, checksRes] = await Promise.all([
      db.prepare("SELECT day, body, revision, updated_at FROM work_notes ORDER BY day DESC LIMIT 60").all<{
        day: string;
        body: string;
        revision: number;
        updated_at: string;
      }>(),
      db.prepare("SELECT day, COUNT(*) as cnt FROM work_note_photos GROUP BY day").all<{
        day: string;
        cnt: number;
      }>(),
      db.prepare("SELECT id, day, title, time, group_name, details, completed, deleted_at, revision, updated_at FROM agenda_manual_items WHERE deleted_at IS NULL ORDER BY day DESC, created_at ASC").all<{
        id: string;
        day: string;
        title: string;
        time: string | null;
        group_name: string;
        details: string | null;
        completed: number;
        deleted_at: string | null;
        revision: number;
        updated_at: string;
      }>(),
      db.prepare("SELECT source_id, notion_page_id, hidden, done_override, title_override, time_override, group_override, details_override, overridden_fields, revision, updated_at FROM agenda_overrides").all<{
        source_id: string;
        notion_page_id: string | null;
        hidden: number;
        done_override: number | null;
        title_override: string | null;
        time_override: string | null;
        group_override: string | null;
        details_override: string | null;
        overridden_fields: string;
        revision: number;
        updated_at: string;
      }>(),
      db.prepare("SELECT reminder_id, due, completed, updated_at FROM reminder_checks").all<{
        reminder_id: string;
        due: string | null;
        completed: number;
        updated_at: string;
      }>(),
    ]);

    const photoMap = new Map<string, number>();
    for (const r of photosCountRes.results) photoMap.set(r.day, Number(r.cnt) || 0);

    return json({
      ok: true,
      serverTime: nowIso(),
      notes: notesRes.results.map((r) => ({
        day: r.day,
        body: r.body,
        revision: r.revision,
        updatedAt: r.updated_at,
        photoCount: photoMap.get(r.day) ?? 0,
      })),
      manualItems: manualRes.results.map((r) => ({
        id: r.id,
        day: r.day,
        title: r.title,
        time: r.time,
        group: r.group_name,
        details: r.details,
        completed: Boolean(r.completed),
        revision: r.revision,
        updatedAt: r.updated_at,
      })),
      overrides: overridesRes.results.map((r) => ({
        sourceId: r.source_id,
        notionPageId: r.notion_page_id,
        hidden: Boolean(r.hidden),
        doneOverride: r.done_override === null ? null : Boolean(r.done_override),
        titleOverride: r.title_override,
        timeOverride: r.time_override,
        groupOverride: r.group_override,
        detailsOverride: r.details_override,
        overriddenFields: safeJsonArray(r.overridden_fields),
        revision: r.revision,
        updatedAt: r.updated_at,
      })),
      createdReminders: await listCreatedReminders(db),
      remindersSnapshot: await readRemindersSnapshotForState(db),
      calendarSnapshot: await readCalendarSnapshotForState(db),
      reminderChecks: checksRes.results.map((r) => ({
        reminderId: r.reminder_id,
        due: r.due,
        completed: Boolean(r.completed),
        updatedAt: r.updated_at,
      })),
    });
  }

  // GET/PUT /api/notes/:day
  const noteMatch = path.match(/^\/api\/notes\/(\d{4}-\d{2}-\d{2})$/);
  if (noteMatch) {
    const day = noteMatch[1];
    if (!DAY_RE.test(day)) return json({ ok: false, error: "invalid_day" }, 400);

    if (method === "GET") {
      const note = await db.prepare("SELECT day, body, revision, created_at, updated_at FROM work_notes WHERE day = ?").bind(day).first<{
        day: string;
        body: string;
        revision: number;
        created_at: string;
        updated_at: string;
      }>();
      if (!note) return json({ ok: true, note: null });
      const photos = await db.prepare("SELECT id, position, mime_type, data_url, created_at FROM work_note_photos WHERE day = ? ORDER BY position ASC").bind(day).all<{
        id: string;
        position: number;
        mime_type: string;
        data_url: string;
        created_at: string;
      }>();
      return json({
        ok: true,
        note: {
          day: note.day,
          body: note.body,
          revision: note.revision,
          createdAt: note.created_at,
          updatedAt: note.updated_at,
          photos: photos.results.map((p) => ({
            id: p.id,
            position: p.position,
            mimeType: p.mime_type,
            dataUrl: p.data_url,
            createdAt: p.created_at,
          })),
        },
      });
    }

    if (method === "PUT") {
      const payload = await readJson(request);
      if (!payload || typeof payload.body !== "string") {
        return json({ ok: false, error: "invalid_body" }, 400);
      }
      const photosIn = Array.isArray(payload.photos) ? payload.photos : null;
      if (photosIn && photosIn.length > MAX_PHOTOS) {
        return json({ ok: false, error: "too_many_photos", max: MAX_PHOTOS }, 400);
      }
      const existing = await db.prepare("SELECT revision FROM work_notes WHERE day = ?").bind(day).first<{ revision: number }>();
      const baseRev = typeof payload.baseRevision === "number" ? payload.baseRevision : null;
      if (existing && baseRev !== null && baseRev !== existing.revision) {
        return json({ ok: false, error: "conflict", serverRevision: existing.revision }, 409);
      }
      const ts = nowIso();
      const nextRev = existing ? existing.revision + 1 : 1;
      const stmts: D1PreparedStatement[] = [
        db
          .prepare(
            "INSERT INTO work_notes (day, body, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(day) DO UPDATE SET body = excluded.body, revision = excluded.revision, updated_at = excluded.updated_at",
          )
          .bind(day, payload.body, nextRev, ts, ts),
      ];
      if (photosIn) {
        stmts.push(db.prepare("DELETE FROM work_note_photos WHERE day = ?").bind(day));
        for (let i = 0; i < photosIn.length; i++) {
          const p = photosIn[i] as Record<string, unknown>;
          const pid = typeof p.id === "string" && p.id ? p.id : crypto.randomUUID();
          const dataUrl = typeof p.dataUrl === "string" ? p.dataUrl : "";
          const embeddedMime = /^data:([a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+)[;,]/i.exec(dataUrl.slice(0, 300))?.[1]?.toLowerCase();
          const mime = embeddedMime && !embeddedMime.startsWith("image/")
            ? embeddedMime
            : typeof p.mimeType === "string" && p.mimeType.startsWith("image/") ? p.mimeType : "image/jpeg";
          if (!dataUrl || dataUrl.length > MAX_PHOTO_CHARS) {
            return json({ ok: false, error: "photo_too_large" }, 400);
          }
          stmts.push(
            db
              .prepare("INSERT INTO work_note_photos (id, day, position, mime_type, data_url, created_at) VALUES (?, ?, ?, ?, ?, ?)")
              .bind(pid, day, i, mime, dataUrl, ts),
          );
        }
      }
      await db.batch(stmts);
      return json({
        ok: true,
        note: {
          day,
          body: payload.body,
          revision: nextRev,
          updatedAt: ts,
          photoCount: photosIn ? photosIn.length : undefined,
        },
      });
    }
  }

  // POST /api/agenda/manual
  if (path === "/api/agenda/manual" && method === "POST") {
    const payload = await readJson(request);
    if (!payload) return json({ ok: false, error: "invalid_json" }, 400);
    const title = typeof payload.title === "string" ? payload.title.trim() : "";
    const day = typeof payload.day === "string" && DAY_RE.test(payload.day) ? payload.day : "";
    const group = typeof payload.group === "string" && GROUPS.has(payload.group) ? payload.group : "your_tasks";
    if (!title || !day) return json({ ok: false, error: "missing_title_or_day" }, 400);
    const id = typeof payload.id === "string" && payload.id.trim() ? payload.id.trim() : crypto.randomUUID();
    const time = typeof payload.time === "string" && payload.time.trim() ? payload.time.trim() : null;
    const details = typeof payload.details === "string" && payload.details.trim() ? payload.details.trim() : null;
    const completed = payload.completed ? 1 : 0;
    const ts = nowIso();
    await db
      .prepare(
        "INSERT INTO agenda_manual_items (id, day, title, time, group_name, details, completed, deleted_at, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title, time = excluded.time, group_name = excluded.group_name, details = excluded.details, completed = excluded.completed, deleted_at = NULL, revision = agenda_manual_items.revision + 1, updated_at = excluded.updated_at",
      )
      .bind(id, day, title, time, group, details, completed, ts, ts)
      .run();
    return json({
      ok: true,
      item: { id, day, title, time, group, details, completed: Boolean(completed), revision: 1, updatedAt: ts },
    });
  }

  // PUT/DELETE /api/agenda/manual/:id
  const manualMatch = path.match(/^\/api\/agenda\/manual\/([^/]+)$/);
  if (manualMatch) {
    const id = decodeURIComponent(manualMatch[1]);
    if (method === "DELETE") {
      const ts = nowIso();
      await db.prepare("UPDATE agenda_manual_items SET deleted_at = ?, revision = revision + 1, updated_at = ? WHERE id = ?").bind(ts, ts, id).run();
      return json({ ok: true, id, deletedAt: ts });
    }
    if (method === "PUT") {
      const payload = await readJson(request);
      if (!payload) return json({ ok: false, error: "invalid_json" }, 400);
      const existing = await db
        .prepare("SELECT id, day, title, time, group_name, details, completed, deleted_at, revision FROM agenda_manual_items WHERE id = ?")
        .bind(id)
        .first<{
          id: string;
          day: string;
          title: string;
          time: string | null;
          group_name: string;
          details: string | null;
          completed: number;
          deleted_at: string | null;
          revision: number;
        }>();
      if (!existing) return json({ ok: false, error: "not_found" }, 404);
      const title = typeof payload.title === "string" && payload.title.trim() ? payload.title.trim() : existing.title;
      const time = payload.time === undefined ? existing.time : typeof payload.time === "string" && payload.time.trim() ? payload.time.trim() : null;
      const group = typeof payload.group === "string" && GROUPS.has(payload.group) ? payload.group : existing.group_name;
      const details = payload.details === undefined ? existing.details : typeof payload.details === "string" && payload.details.trim() ? payload.details.trim() : null;
      const completed = typeof payload.completed === "boolean" ? (payload.completed ? 1 : 0) : existing.completed;
      const deletedAt = payload.deletedAt === undefined ? existing.deleted_at : typeof payload.deletedAt === "string" ? payload.deletedAt : null;
      const ts = nowIso();
      const nextRev = existing.revision + 1;
      await db
        .prepare("UPDATE agenda_manual_items SET title = ?, time = ?, group_name = ?, details = ?, completed = ?, deleted_at = ?, revision = ?, updated_at = ? WHERE id = ?")
        .bind(title, time, group, details, completed, deletedAt, nextRev, ts, id)
        .run();
      return json({
        ok: true,
        item: { id, day: existing.day, title, time, group, details, completed: Boolean(completed), deletedAt, revision: nextRev, updatedAt: ts },
      });
    }
  }

  // PUT /api/agenda/overrides/:sourceId
  const ovMatch = path.match(/^\/api\/agenda\/overrides\/([^/]+)$/);
  if (ovMatch && method === "PUT") {
    const sourceId = decodeURIComponent(ovMatch[1]);
    const payload = await readJson(request);
    if (!payload) return json({ ok: false, error: "invalid_json" }, 400);
    const ts = nowIso();
    const notionPageId = typeof payload.notionPageId === "string" ? payload.notionPageId : null;
    const hidden = payload.hidden ? 1 : 0;
    const doneOverride = typeof payload.doneOverride === "boolean" ? (payload.doneOverride ? 1 : 0) : null;
    const titleOverride = typeof payload.titleOverride === "string" ? payload.titleOverride : null;
    const timeOverride = typeof payload.timeOverride === "string" ? payload.timeOverride : null;
    const groupOverride = typeof payload.groupOverride === "string" && GROUPS.has(payload.groupOverride) ? payload.groupOverride : null;
    const detailsOverride = typeof payload.detailsOverride === "string" ? payload.detailsOverride : null;
    const overriddenFields = JSON.stringify(Array.isArray(payload.overriddenFields) ? payload.overriddenFields : []);

    const stmts: D1PreparedStatement[] = [
      db
        .prepare(
          "INSERT INTO agenda_overrides (source_id, notion_page_id, hidden, done_override, title_override, time_override, group_override, details_override, overridden_fields, revision, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?) ON CONFLICT(source_id) DO UPDATE SET notion_page_id = COALESCE(excluded.notion_page_id, agenda_overrides.notion_page_id), hidden = excluded.hidden, done_override = excluded.done_override, title_override = excluded.title_override, time_override = excluded.time_override, group_override = excluded.group_override, details_override = excluded.details_override, overridden_fields = excluded.overridden_fields, revision = agenda_overrides.revision + 1, updated_at = excluded.updated_at",
        )
        .bind(sourceId, notionPageId, hidden, doneOverride, titleOverride, timeOverride, groupOverride, detailsOverride, overriddenFields, ts),
    ];

    let queuedId: string | undefined;
    if (payload.queueNotionDoesntApply === true || payload.queueNotionRestore === true) {
      queuedId = typeof payload.mutationId === "string" && payload.mutationId ? payload.mutationId : crypto.randomUUID();
      const kind = payload.queueNotionRestore === true ? "notion_restore" : "notion_hide";
      const outPayload = JSON.stringify({
        sourceId,
        notionPageId,
        doesntApply: kind === "notion_hide",
        title: typeof payload.title === "string" ? payload.title : undefined,
      });
      stmts.push(
        db
          .prepare(
            "INSERT OR IGNORE INTO sync_outbox (id, kind, target_id, payload, state, attempts, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', 0, ?, ?)",
          )
          .bind(queuedId, kind, sourceId, outPayload, ts, ts),
      );
    }

    await db.batch(stmts);
    return json({
      ok: true,
      override: {
        sourceId,
        notionPageId,
        hidden: Boolean(hidden),
        doneOverride: doneOverride === null ? null : Boolean(doneOverride),
        titleOverride,
        timeOverride,
        groupOverride,
        detailsOverride,
        updatedAt: ts,
      },
      queuedId,
    });
  }

  // PUT/DELETE /api/reminders/created/:clientId
  const createdMatch = path.match(/^\/api\/reminders\/created\/([^/]+)$/);
  if (createdMatch) {
    return handleCreatedReminder(request, db, createdMatch[1]);
  }

  // POST /api/reminders/check
  if (path === "/api/reminders/check" && method === "POST") {
    const payload = await readJson(request);
    if (!payload || typeof payload.reminderId !== "string" || typeof payload.completed !== "boolean") {
      return json({ ok: false, error: "invalid_reminder_check" }, 400);
    }
    const ts = nowIso();
    const reminderId = payload.reminderId.trim();
    const due = typeof payload.due === "string" ? payload.due : null;
    const completed = payload.completed ? 1 : 0;
    const queuedId = typeof payload.mutationId === "string" && payload.mutationId ? payload.mutationId : crypto.randomUUID();
    const kind = payload.completed ? "reminder_complete" : "reminder_uncomplete";
    const outPayload = JSON.stringify({
      reminderId,
      title: typeof payload.title === "string" ? payload.title : undefined,
      list: typeof payload.list === "string" ? payload.list : undefined,
      due,
      completed: payload.completed,
    });

    await db.batch([
      db
        .prepare(
          "INSERT INTO reminder_checks (reminder_id, due, completed, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(reminder_id) DO UPDATE SET due = excluded.due, completed = excluded.completed, updated_at = excluded.updated_at",
        )
        .bind(reminderId, due, completed, ts),
      db
        .prepare(
          "INSERT OR IGNORE INTO sync_outbox (id, kind, target_id, payload, state, attempts, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', 0, ?, ?)",
        )
        .bind(queuedId, kind, reminderId, outPayload, ts, ts),
    ]);

    return json({
      ok: true,
      check: { reminderId, due, completed: payload.completed, updatedAt: ts },
      queuedId,
    });
  }

  if (path === REMINDERS_SNAPSHOT_PATH) return handleRemindersSnapshot(request, db);
  if (path === CALENDAR_SNAPSHOT_PATH) return handleCalendarSnapshot(request, db);

  // GET /api/queue/pending?kind=all|notion|reminders
  if (path === "/api/queue/pending" && method === "GET") {
    const kindFilter = url.searchParams.get("kind") ?? "all";
    let query = "SELECT id, kind, target_id, payload, state, attempts, last_error, created_at, updated_at FROM sync_outbox WHERE state = 'pending'";
    if (kindFilter === "notion") {
      query += " AND kind IN ('notion_hide','notion_restore','notion_edit')";
    } else if (kindFilter === "reminders") {
      query += " AND kind IN ('reminder_complete','reminder_uncomplete','reminder_create')";
    }
    query += " ORDER BY created_at ASC LIMIT 200";
    const rows = await db.prepare(query).all<{
      id: string;
      kind: string;
      target_id: string;
      payload: string;
      state: string;
      attempts: number;
      last_error: string | null;
      created_at: string;
      updated_at: string;
    }>();
    return json({
      ok: true,
      items: rows.results.map((r) => ({
        id: r.id,
        kind: r.kind,
        targetId: r.target_id,
        payload: safeJsonObject(r.payload),
        state: r.state,
        attempts: r.attempts,
        lastError: r.last_error,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
    });
  }

  // POST /api/queue/ack
  if (path === "/api/queue/ack" && method === "POST") {
    const payload = await readJson(request);
    const ids = Array.isArray(payload?.ids) ? payload.ids.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
    if (ids.length === 0) return json({ ok: false, error: "missing_ids" }, 400);
    const nextState = payload?.state === "failed" || payload?.state === "conflict" || payload?.state === "cancelled" ? payload.state : "applied";
    const errText = typeof payload?.error === "string" ? payload.error : null;
    const ts = nowIso();

    const appleIds = new Map<string, string>();
    if (payload?.appleId !== undefined) {
      if (ids.length !== 1 || typeof payload.appleId !== "string" || !payload.appleId.trim()) {
        return json({ ok: false, error: "invalid_apple_id" }, 400);
      }
      appleIds.set(ids[0], payload.appleId.trim());
    }
    if (payload?.appleIds !== undefined) {
      if (!payload.appleIds || typeof payload.appleIds !== "object" || Array.isArray(payload.appleIds)) {
        return json({ ok: false, error: "invalid_apple_id" }, 400);
      }
      for (const [id, value] of Object.entries(payload.appleIds)) {
        if (!ids.includes(id) || typeof value !== "string" || !value.trim() || (appleIds.has(id) && appleIds.get(id) !== value.trim())) {
          return json({ ok: false, error: "invalid_apple_id" }, 400);
        }
        appleIds.set(id, value.trim());
      }
    }
    if (appleIds.size > 0) {
      if (nextState !== "applied") return json({ ok: false, error: "apple_id_requires_applied" }, 400);
      for (const id of appleIds.keys()) {
        const row = await db.prepare("SELECT c.client_id, c.apple_id, q.state FROM reminder_creations c JOIN sync_outbox q ON q.id = c.queue_id WHERE q.id = ? AND q.kind = 'reminder_create' AND c.deleted_at IS NULL")
          .bind(id).first<{ client_id: string; apple_id: string | null; state: string }>();
        if (!row) return json({ ok: false, error: "apple_id_requires_current_reminder_create", id }, 409);
        if (row.state === "cancelled") return json({ ok: false, error: "queue_item_cancelled", id }, 409);
        if (row.apple_id && row.apple_id !== appleIds.get(id)) return json({ ok: false, error: "apple_id_conflict", id }, 409);
      }
    }

    const stmts: D1PreparedStatement[] = [];
    for (const [id, appleId] of appleIds) {
      stmts.push(db.prepare(`UPDATE reminder_creations SET apple_id = ?
        WHERE queue_id = ? AND deleted_at IS NULL AND (apple_id IS NULL OR apple_id = ?)
          AND EXISTS (SELECT 1 FROM sync_outbox WHERE id = ? AND state <> 'cancelled')`).bind(appleId, id, appleId, id));
    }
    for (const id of ids) {
      stmts.push(
        db.prepare("UPDATE sync_outbox SET state = ?, attempts = attempts + 1, last_error = ?, updated_at = ? WHERE id = ? AND (kind <> 'reminder_create' OR state <> 'cancelled')")
          .bind(nextState, errText, ts, id),
      );
    }
    const results = await db.batch<{ meta?: { changes?: number } }>(stmts);
    if (results.some((r) => r && r.meta && typeof r.meta.changes === "number" && r.meta.changes === 0)) {
      let updated = 0;
      for (const r of results.slice(appleIds.size)) updated += r?.meta?.changes ?? 0;
      // Preserve legacy responses unless a cancelled or missing creation was involved.
      for (const id of ids) {
        const row = await db.prepare("SELECT kind, state FROM sync_outbox WHERE id = ?").bind(id).first<{ kind: string; state: string }>();
        if (row?.kind === "reminder_create" && row.state === "cancelled" && nextState !== "cancelled") {
          return json({ ok: false, error: "queue_item_cancelled", id, updated, state: nextState }, 409);
        }
      }
    }
    const firstApple = appleIds.size > 0 ? { appleId: appleIds.size === 1 ? [...appleIds.values()][0] : undefined } : {};
    return json({
      ok: true,
      updated: ids.length,
      state: nextState,
      ...(appleIds.size === 1 ? firstApple : {}),
      ...(appleIds.size > 1 ? { appleIds: Object.fromEntries(appleIds) } : {}),
    });
  }

  return json({ ok: false, error: "not_found" }, 404);
}

function safeJsonArray(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function safeJsonObject(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === WIDGET_PATH) {
      return handleWidget(request, env);
    }
    const denied = denyScopedCredentialElsewhere(request, env);
    if (denied) return denied;
    if (url.pathname.startsWith("/api/")) {
      return handleApiRequest(request, env);
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not found", { status: 404 });
  },
};

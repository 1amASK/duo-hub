import type { D1Database } from "./index";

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
  status: "pending" | "processing" | "applied" | "cancelled" | "failed" | "conflict";
}

interface Row {
  client_id: string;
  title: string;
  list: string;
  due: string | null;
  all_day: number;
  notes: string | null;
  revision: number;
  mutation_id: string;
  deleted_at: string | null;
  apple_id: string | null;
  created_at: string;
  updated_at: string;
  queue_id: string | null;
  queue_created_at: string | null;
  queue_state: CreatedReminder["status"] | null;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

const SELECT = `SELECT c.*, q.created_at AS queue_created_at, q.state AS queue_state
  FROM reminder_creations c LEFT JOIN sync_outbox q ON q.id = c.queue_id`;

function convert(r: Row): CreatedReminder {
  return {
    clientId: r.client_id,
    title: r.title,
    list: r.list,
    due: r.due,
    allDay: Boolean(r.all_day),
    notes: r.notes,
    revision: r.revision,
    mutationId: r.mutation_id,
    deletedAt: r.deleted_at,
    appleId: r.apple_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    queueId: r.queue_id || null,
    queueCreatedAt: r.queue_created_at ?? null,
    status: r.deleted_at ? "cancelled" : (r.queue_state ?? "pending"),
  };
}

export async function listCreatedReminders(db: D1Database): Promise<CreatedReminder[]> {
  const rows = await db.prepare(`${SELECT} ORDER BY c.created_at ASC`).all<Row>();
  return rows.results.map(convert);
}

async function getOne(db: D1Database, clientId: string): Promise<CreatedReminder | null> {
  const row = await db.prepare(`${SELECT} WHERE c.client_id = ?`).bind(clientId).first<Row>();
  return row ? convert(row) : null;
}

const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const LISTS = new Set(["Reminders", "Work", "Life", "Learning", "Shopping"]);

function pacificToday(): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const d = new Date(day + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

export async function handleCreatedReminder(
  request: Request,
  db: D1Database,
  clientId: string,
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== "PUT" && method !== "DELETE") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!ID_RE.test(clientId)) return json({ ok: false, error: "invalid_client_id" }, 400);

  let p: Record<string, unknown>;
  try {
    const v = await request.json();
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("invalid");
    p = v as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: "invalid_json" }, 400);
  }

  const revision = p.revision;
  const mutationId = p.mutationId;
  if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 1 ||
      typeof mutationId !== "string" || !ID_RE.test(mutationId)) {
    return json({ ok: false, error: "invalid_revision" }, 400);
  }

  const existing = await getOne(db, clientId);
  if (existing && existing.mutationId === mutationId) {
    return json({ ok: true, reminder: existing });
  }
  const ts = new Date().toISOString();

  if (method === "DELETE") {
    if (existing?.deletedAt) return json({ ok: true, reminder: existing });
    await db.batch([
      db.prepare(`UPDATE sync_outbox SET state = 'cancelled', updated_at = ?
        WHERE state IN ('pending','failed') AND id = (
          SELECT queue_id FROM reminder_creations
          WHERE client_id = ? AND deleted_at IS NULL AND revision < ?
        )`).bind(ts, clientId, revision),
      db.prepare(`UPDATE reminder_creations
        SET deleted_at = ?, revision = ?, mutation_id = ?, updated_at = ?
        WHERE client_id = ? AND deleted_at IS NULL AND revision < ?
          AND (SELECT state FROM sync_outbox WHERE id = reminder_creations.queue_id) = 'cancelled'`)
        .bind(ts, revision, mutationId, ts, clientId, revision),
      db.prepare(`INSERT OR IGNORE INTO reminder_creations
        (client_id, title, list, due, all_day, notes, queue_id, revision, mutation_id, deleted_at, apple_id, created_at, updated_at)
        VALUES (?, '', 'Reminders', NULL, 1, NULL, '', ?, ?, ?, NULL, ?, ?)`)
        .bind(clientId, revision, mutationId, ts, ts, ts),
    ]);
  } else {
    const title = typeof p.title === "string" ? p.title.trim() : "";
    if (!title || title.length > 500) return json({ ok: false, error: "invalid_title" }, 400);
    const list = p.list === undefined ? "Reminders" : p.list;
    if (typeof list !== "string" || !LISTS.has(list)) return json({ ok: false, error: "invalid_list" }, 400);
    const notes = typeof p.notes === "string" && p.notes.trim() ? p.notes.trim() : null;
    if ((p.notes !== undefined && p.notes !== null && typeof p.notes !== "string") || (notes && notes.length > 10000)) {
      return json({ ok: false, error: "invalid_notes" }, 400);
    }
    const due = p.due === undefined ? pacificToday() : p.due;
    if (typeof due !== "string" || !validDay(due.slice(0, 10))) return json({ ok: false, error: "invalid_due" }, 400);
    const allDay = due.length === 10;
    if (!allDay && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(due) || Number.isNaN(Date.parse(due)))) {
      return json({ ok: false, error: "invalid_due" }, 400);
    }
    if (p.allDay !== undefined && p.allDay !== allDay) return json({ ok: false, error: "invalid_all_day" }, 400);

    // The hub only creates reminders for today. Offline writes keep the date on which they were made.
    if (due.slice(0, 10) > pacificToday()) return json({ ok: false, error: "due_must_be_today" }, 400);

    const queueId = "create-" + mutationId;
    const payload = JSON.stringify({ title, list, due, allDay, notes, clientId });
    await db.batch([
      db.prepare(`INSERT OR IGNORE INTO sync_outbox
        (id, kind, target_id, payload, state, attempts, created_at, updated_at)
        SELECT ?, 'reminder_create', ?, ?, 'pending', 0, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM reminder_creations WHERE client_id = ?)
          OR EXISTS (
            SELECT 1 FROM reminder_creations c JOIN sync_outbox q ON q.id = c.queue_id
            WHERE c.client_id = ? AND c.deleted_at IS NULL AND c.revision < ?
              AND q.state IN ('pending','failed')
          )`).bind(queueId, clientId, payload, ts, ts, clientId, clientId, revision),
      db.prepare(`UPDATE sync_outbox SET state = 'cancelled', updated_at = ?
        WHERE id = (SELECT queue_id FROM reminder_creations WHERE client_id = ? AND revision < ?)
          AND id <> ? AND state IN ('pending','failed')
          AND EXISTS (SELECT 1 FROM sync_outbox n WHERE n.id = ? AND n.state = 'pending')`)
        .bind(ts, clientId, revision, queueId, queueId),
      db.prepare(`INSERT INTO reminder_creations
        (client_id, title, list, due, all_day, notes, queue_id, revision, mutation_id, deleted_at, apple_id, created_at, updated_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?
        WHERE EXISTS (SELECT 1 FROM sync_outbox WHERE id = ? AND target_id = ? AND state = 'pending')
        ON CONFLICT(client_id) DO UPDATE SET
          title = excluded.title, list = excluded.list, due = excluded.due, all_day = excluded.all_day,
          notes = excluded.notes, queue_id = excluded.queue_id, revision = excluded.revision,
          mutation_id = excluded.mutation_id, updated_at = excluded.updated_at
        WHERE reminder_creations.revision < excluded.revision AND reminder_creations.deleted_at IS NULL`)
        .bind(clientId, title, list, due, allDay ? 1 : 0, notes, queueId, revision, mutationId, ts, ts, queueId, clientId),
    ]);
  }

  const result = await getOne(db, clientId);
  if (result?.mutationId === mutationId) return json({ ok: true, reminder: result });
  return json({ ok: false, error: "reminder_conflict", reminder: result }, 409);
}

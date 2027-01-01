import type { D1Database } from "./index";
import {
  MAX_REMINDERS_SNAPSHOT_BYTES,
  parseStoredRemindersSnapshot,
  validateRemindersSnapshot,
  type StoredRemindersSnapshot,
} from "../src/reminders-snapshot";

function reply(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra },
  });
}

export async function readRemindersSnapshot(db: D1Database): Promise<StoredRemindersSnapshot | null> {
  const row = await db.prepare("SELECT snapshot, received_at FROM reminders_snapshot WHERE id = 1")
    .first<{ snapshot: string; received_at: string }>();
  if (!row) return null;
  try {
    return parseStoredRemindersSnapshot({ ...(JSON.parse(row.snapshot) as Record<string, unknown>), receivedAt: row.received_at });
  } catch {
    return null;
  }
}

export async function readRemindersSnapshotForState(db: D1Database): Promise<StoredRemindersSnapshot | null> {
  try {
    return await readRemindersSnapshot(db);
  } catch {
    // Keep the rest of the app state available before the migration or after a read failure.
    return null;
  }
}

async function limitedBody(request: Request): Promise<{ tooLarge: boolean; bytes: Uint8Array }> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > MAX_REMINDERS_SNAPSHOT_BYTES) {
    return { tooLarge: true, bytes: new Uint8Array() };
  }
  if (!request.body) return { tooLarge: false, bytes: new Uint8Array() };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_REMINDERS_SNAPSHOT_BYTES) {
      await reader.cancel().catch(() => undefined);
      return { tooLarge: true, bytes: new Uint8Array() };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { tooLarge: false, bytes };
}

// Access at the edge gates /api/queue/* for both the owner and the duo-hub-box-sync service token.
export async function handleRemindersSnapshot(request: Request, db: D1Database): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method === "GET") {
    return reply({ ok: true, remindersSnapshot: await readRemindersSnapshot(db) });
  }
  if (method !== "PUT") return reply({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET, PUT" });

  const body = await limitedBody(request);
  if (body.tooLarge) return reply({ ok: false, error: "payload_too_large", maxBytes: MAX_REMINDERS_SNAPSHOT_BYTES }, 413);

  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body.bytes));
  } catch {
    return reply({ ok: false, error: "invalid_json" }, 400);
  }
  const parsed = validateRemindersSnapshot(value);
  if (!parsed.ok) return reply({ ok: false, error: "invalid_reminders_snapshot", field: parsed.field }, 400);

  const snapshot = parsed.value;
  const receivedAt = new Date().toISOString();
  const result = await db.prepare(
    "INSERT INTO reminders_snapshot (id, snapshot, updated_at_ms, received_at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET snapshot = excluded.snapshot, updated_at_ms = excluded.updated_at_ms, received_at = excluded.received_at WHERE excluded.updated_at_ms >= reminders_snapshot.updated_at_ms",
  ).bind(JSON.stringify(snapshot), Date.parse(snapshot.updatedAt), receivedAt).run();

  if (!result.success) return reply({ ok: false, error: "save_failed" }, 500);
  if (result.meta?.changes === 0) {
    const current = await readRemindersSnapshot(db);
    return reply({ ok: false, error: "stale_reminders_snapshot", currentUpdatedAt: current?.updatedAt ?? null }, 409);
  }
  return reply({ ok: true, remindersSnapshot: { ...snapshot, receivedAt } });
}

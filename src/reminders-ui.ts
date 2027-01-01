import { noteEditorHtml, noteToolbarHtml } from "./note-editor";
import { attachmentThumbHtml } from "./attachment-viewer";
import { attachmentInfo, attachmentKind } from "./attachment-data";
import { noteBodyHtml } from "./note-bullets";
import { ICONS, UI_ICONS } from "./icons";
import { escapeHtml } from "./format";
import {
  MAX_NOTE_PHOTOS,
  formatSyncTime,
  type LocalNote,
  type RemindersLocalState,
} from "./reminders-store";
import type { AppleReminderItem, Snapshot, WorkGroup } from "./types";
import { editableCreation, matchCreatedReminders } from "./created-reminders";

export interface MergedAgendaItem {
  id: string;
  source: "work" | "manual";
  notionPageId?: string | null;
  day: string | null;
  title: string;
  group: WorkGroup;
  time: string | null;
  detail: string | null;
  done: boolean;
}

export interface MergedReminderItem {
  id: string;
  title: string;
  list: string;
  due: string | null;
  allDay: boolean;
  repeat: string | null;
  completed: boolean;
  overdue: boolean;
  dueToday: boolean;
  upcoming: boolean;
  undatedShopping: boolean;
  dueLabel: string;
  pendingSync: boolean;
  creationId?: string;
  creationEditable?: boolean;
  notes?: string | null;
}

export interface AgendaFormState {
  mode: "add" | "edit";
  source: "manual" | "work";
  id?: string;
  title: string;
  time: string;
  group: WorkGroup;
  details: string;
}

export interface ReminderFormState {
  clientId?: string;
  day: string;
  title: string;
  time: string;
  notes: string;
}

export interface UndoToastState {
  id: string;
  title: string;
  source: "manual" | "work";
  subtitle: string;
}

export interface RemindersUiState {
  selectedDay: string;
  selectedReminderId: string | null;
  shoppingOpen: boolean;
  upcomingOpen: boolean;
  swipedRowId: string | null;
  form: AgendaFormState | null;
  reminderForm?: ReminderFormState | null;
  toast: UndoToastState | null;
}

const LIST_COLORS: Record<string, string> = {
  Reminders: "#0055c9",
  Work: "#9a4f00",
  Life: "#1d7a36",
  Learning: "#6f3cc2",
  Shopping: "#b13d59",
};

const GROUP_ORDER: { id: WorkGroup; label: string }[] = [
  { id: "your_tasks", label: "Your Tasks" },
  { id: "track", label: "Track" },
  { id: "general", label: "General" },
  { id: "maybe", label: "Maybe" },
];

function listColor(list: string): string {
  return LIST_COLORS[list] ?? "#0055c9";
}

function isoDateOf(due: string | null | undefined): string | null {
  if (!due) return null;
  const m = due.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function formatDateHeading(isoDate: string): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" }).format(dt);
}

function formatShortDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(dt);
}

function formatDueTime(due: string, allDay: boolean): string {
  if (allDay || due.length <= 10) return "";
  const d = new Date(due);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
}

export function mergeReminders(snapshot: Snapshot, local: RemindersLocalState): {
  todayItems: MergedReminderItem[];
  upcomingItems: MergedReminderItem[];
  shoppingItems: MergedReminderItem[];
  shoppingCount: number;
  allItems: MergedReminderItem[];
} {
  const today = snapshot.today.date;
  const horizon = addDaysIso(today, 7);
  const rawItems: AppleReminderItem[] = snapshot.reminders?.items ?? [];

  const allItems: MergedReminderItem[] = rawItems.map((item) => {
    const check = local.reminderChecks[item.id];
    const completed = check ? check.completed : Boolean(item.completed);
    const pendingSync = Boolean(check?.dirty);
    const dueDate = isoDateOf(item.due);
    const isShopping = item.list.toLowerCase() === "shopping";
    const overdue = Boolean(dueDate && dueDate < today && !completed);
    const dueToday = Boolean(dueDate && dueDate === today);
    const upcoming = Boolean(dueDate && dueDate > today && dueDate <= horizon);
    const undatedShopping = isShopping && !dueDate;

    let dueLabel = "";
    if (dueDate) {
      const timePart = formatDueTime(item.due ?? "", Boolean(item.allDay));
      if (overdue) {
        dueLabel = `Overdue · ${formatShortDate(dueDate)}`;
      } else if (dueToday) {
        dueLabel = timePart || "Today";
      } else {
        dueLabel = timePart ? `${formatShortDate(dueDate)} · ${timePart}` : formatShortDate(dueDate);
      }
    }

    return {
      id: item.id,
      title: item.title,
      list: item.list,
      due: item.due ?? null,
      allDay: Boolean(item.allDay),
      repeat: item.repeat ?? null,
      completed,
      overdue,
      dueToday,
      upcoming,
      undatedShopping,
      dueLabel,
      pendingSync,
    };
  });

  const matches = matchCreatedReminders(local.createdReminders, rawItems);
  for (const c of Object.values(local.createdReminders ?? {})) {
    if (c.deletedAt || matches.has(c.clientId) || c.matchedId) continue;
    const dueDate = isoDateOf(c.due);
    const overdue = Boolean(dueDate && dueDate < today);
    const dueToday = Boolean(dueDate && dueDate === today);
    const timePart = c.due ? formatDueTime(c.due, c.allDay) : "";
    allItems.push({
      id: "created:" + c.clientId,
      title: c.title,
      list: c.list,
      due: c.due,
      allDay: c.allDay,
      repeat: null,
      completed: false,
      overdue,
      dueToday,
      upcoming: false,
      undatedShopping: false,
      dueLabel: !dueDate ? "" : overdue ? "Overdue · " + formatShortDate(dueDate) : timePart || "Today",
      pendingSync: c.dirty,
      creationId: c.clientId,
      creationEditable: editableCreation(c),
      notes: c.notes,
    });
  }

  const todayItems = allItems
    .filter((r) => {
      if (r.completed) return false;
      if (r.creationId) {
        const c = local.createdReminders?.[r.creationId];
        const pending = c && c.status !== "applied";
        return r.dueToday || r.overdue || Boolean(!r.due && pending);
      }
      return r.overdue || r.dueToday;
    })
    .sort((a, b) => {
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      return (a.due ?? "").localeCompare(b.due ?? "");
    });

  const upcomingItems = allItems
    .filter((r) => r.upcoming && !r.undatedShopping)
    .sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));

  const shoppingItems = allItems.filter((r) => r.undatedShopping);
  const explicitCount = snapshot.reminders?.shoppingCount;
  const shoppingCount = typeof explicitCount === "number" ? Math.max(explicitCount, shoppingItems.length) : shoppingItems.length;

  return { todayItems, upcomingItems, shoppingItems, shoppingCount, allItems };
}

export function previewRemindersForToday(snapshot: Snapshot, local: RemindersLocalState): { title: string; detail?: string; overdue?: boolean }[] {
  const merged = mergeReminders(snapshot, local);
  const out: { title: string; detail?: string; overdue?: boolean }[] = [];
  const seen = new Set<string>();

  const candidates = merged.todayItems.filter((r) => !r.completed);

  for (const r of candidates) {
    const key = r.title.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const parts = [r.list, r.dueLabel, r.repeat ? `Repeats ${r.repeat.toLowerCase()}` : ""].filter(Boolean);
    if (r.creationId) parts.push("Adding to Apple Reminders");
    out.push({ title: r.title, detail: parts.join(" · "), overdue: r.overdue });
    if (out.length >= 3) return out;
  }

  return out;
}

export function mergeWorkAgenda(snapshot: Snapshot, local: RemindersLocalState, day: string): MergedAgendaItem[] {
  const out: MergedAgendaItem[] = [];

  for (const item of snapshot.work?.items ?? []) {
    const ov = local.overrides[item.id];
    if (ov?.hidden) continue;
    out.push({
      id: item.id,
      source: "work",
      notionPageId: item.notionPageId ?? null,
      day: item.date ?? null,
      title: ov?.titleOverride ?? item.title,
      group: ov?.groupOverride ?? item.group,
      time: ov?.overriddenFields?.includes("time") ? ov.timeOverride : (ov?.timeOverride ?? item.time ?? null),
      detail: ov?.overriddenFields?.includes("details") ? ov.detailsOverride : (ov?.detailsOverride ?? item.detail ?? null),
      done: ov?.doneOverride !== null && ov?.doneOverride !== undefined ? ov.doneOverride : Boolean(item.done),
    });
  }

  for (const m of Object.values(local.manualItems)) {
    if (m.deletedAt) continue;
    if (m.day && m.day !== day) continue;
    out.push({
      id: m.id,
      source: "manual",
      day: m.day,
      title: m.title,
      group: m.group,
      time: m.time,
      detail: m.details,
      done: m.completed,
    });
  }

  return out;
}

function listBadge(list: string): string {
  return `<span class="rem-list" style="--lc:${listColor(list)}"><i></i><span class="rem-strike">${escapeHtml(list)}</span></span>`;
}

function reminderRowHtml(item: MergedReminderItem, selectedId: string | null): string {
  const selected = selectedId === item.id ? "selected" : "";
  return `<div class="rem-row ${item.completed ? "done" : ""} ${selected}" data-reminder-row="${escapeHtml(item.id)}">
    <button type="button" class="rem-check-btn" data-action="rem-toggle" data-id="${escapeHtml(item.id)}" aria-label="${item.completed ? "Uncheck" : "Complete"} ${escapeHtml(item.title)}" aria-pressed="${item.completed ? "true" : "false"}">
      <span class="rem-check">${item.completed ? UI_ICONS.check : ""}</span>
    </button>
    <button type="button" class="rem-body-btn" data-action="rem-select" data-id="${escapeHtml(item.id)}">
      <span class="rem-title rem-strike">${escapeHtml(item.title)}</span>
      <span class="rem-meta">
        ${listBadge(item.list)}
        ${item.dueLabel ? `<span class="rem-due rem-strike ${item.overdue ? "overdue" : ""}">${escapeHtml(item.dueLabel)}</span>` : ""}
        ${item.repeat ? `<span class="rem-repeat" aria-label="Repeats ${escapeHtml(item.repeat)}">${UI_ICONS.repeat}<span class="rem-strike">${escapeHtml(item.repeat)}</span></span>` : ""}
        ${item.pendingSync ? '<span class="rem-sync-tag">Will sync</span>' : ""}
      </span>
    </button>
  </div>`;
}

function pendingReminderRowHtml(item: MergedReminderItem, selectedId: string | null): string {
  const id = escapeHtml(item.creationId ?? "");
  return `<div class="rem-row rem-created-row ${selectedId === item.id ? "selected" : ""}" data-reminder-row="${escapeHtml(item.id)}">
    <span class="rem-check-btn rem-pending-clock" aria-hidden="true">${UI_ICONS.clock}</span>
    <div class="rem-created-content">
      <button type="button" class="rem-body-btn rem-created-body" data-action="rem-select" data-id="${escapeHtml(item.id)}">
        <span class="rem-title">${escapeHtml(item.title)}</span>
        <span class="rem-meta">${listBadge(item.list)}
          ${item.dueLabel ? `<span class="rem-due ${item.overdue ? "overdue" : ""}">${escapeHtml(item.dueLabel)}</span>` : ""}
        </span>
        <span class="rem-sync-tag rem-adding">${UI_ICONS.clock}Adding to Apple Reminders</span>
        ${item.notes ? `<span class="rem-created-notes">${escapeHtml(item.notes)}</span>` : ""}
      </button>
      ${item.creationEditable ? `<div class="rem-created-actions">
        <button type="button" class="text-btn" data-action="created-edit" data-id="${id}" aria-label="Edit ${escapeHtml(item.title)}">Edit</button>
        <button type="button" class="text-btn rem-created-remove" data-action="created-remove" data-id="${id}" aria-label="Remove ${escapeHtml(item.title)}">Remove</button>
      </div>` : ""}
    </div>
  </div>`;
}

export function remindersHeaderHtml(snapshot: Snapshot, compact = false): string {
  const updated = snapshot.freshness?.reminders ?? snapshot.freshness?.work ?? snapshot.generatedAt;
  const stale = snapshot.reminders?.status === "stale" || snapshot.reminders?.status === "unavailable";
  return `<header class="large ${compact ? "rem-head-compact" : ""}">
    <div class="date">${escapeHtml(formatDateHeading(snapshot.today.date))}</div>
    <h1>Reminders</h1>
    <div class="meta"><span class="dot ${stale ? "warn" : ""}"></span>Updated ${escapeHtml(formatSyncTime(updated))}</div>
  </header>`;
}

export function todaysRemindersCardHtml(
  snapshot: Snapshot,
  local: RemindersLocalState,
  ui: RemindersUiState,
): string {
  const { todayItems } = mergeReminders(snapshot, local);
  const countLabel = todayItems.length > 0 ? `${todayItems.length} due` : "";
  const body = todayItems.length > 0
    ? todayItems.map((i) => i.creationId ? pendingReminderRowHtml(i, ui.selectedReminderId) : reminderRowHtml(i, ui.selectedReminderId)).join("")
    : '<div class="rem-empty">No reminders due today or overdue.</div>';

  return `<section class="card rem-card" aria-label="Today’s Reminders">
    <div class="rem-card-head">
      <h2>${ICONS.reminders}<span>Today’s Reminders</span></h2>
      <div class="rem-agenda-head-r">
        <span class="rem-muted rem-today-count">${escapeHtml(countLabel)}</span>
        <button type="button" class="rem-plus-btn" data-action="created-open" aria-label="Add Reminder">${UI_ICONS.plus}</button>
      </div>
    </div>
    ${body}
  </section>`;
}

export function workAgendaCardHtml(
  snapshot: Snapshot,
  local: RemindersLocalState,
  ui: RemindersUiState,
): string {
  const items = mergeWorkAgenda(snapshot, local, ui.selectedDay);
  const doneCount = items.filter((i) => i.done).length;
  const pct = items.length > 0 ? Math.round((doneCount / items.length) * 100) : 0;

  let groupsHtml = "";
  for (const g of GROUP_ORDER) {
    const groupItems = items.filter((i) => i.group === g.id);
    if (groupItems.length === 0) continue;
    groupsHtml += `<div class="rem-group">${escapeHtml(g.label)}</div>`;
    for (const item of groupItems) {
      const swiped = ui.swipedRowId === item.id;
      groupsHtml += `<div class="rem-swipe-wrap ${swiped ? "swiped" : ""}" data-agenda-swipe="${escapeHtml(item.id)}">
        <div class="rem-swipe-actions">
          <button type="button" class="rem-act-edit" data-action="agenda-edit" data-id="${escapeHtml(item.id)}" data-source="${item.source}">${UI_ICONS.pen}<span>Edit</span></button>
          <button type="button" class="rem-act-remove" data-action="agenda-remove" data-id="${escapeHtml(item.id)}" data-source="${item.source}">${UI_ICONS.trash}<span>Remove</span></button>
        </div>
        <div class="rem-agenda-row ${item.done ? "done" : ""}">
          <button type="button" class="rem-check-btn" data-action="agenda-toggle-done" data-id="${escapeHtml(item.id)}" data-source="${item.source}" aria-label="${item.done ? "Mark not done" : "Mark done"}: ${escapeHtml(item.title)}" aria-pressed="${item.done ? "true" : "false"}">
            <span class="rem-check">${item.done ? UI_ICONS.check : ""}</span>
          </button>
          <div class="rem-agenda-main" data-action="agenda-row-tap" data-id="${escapeHtml(item.id)}">
            <span class="rem-agenda-title rem-strike">${escapeHtml(item.title)}</span>
            ${item.source === "manual" ? `<span class="rem-mine">${UI_ICONS.person}Added by you</span>` : ""}
            ${item.detail ? `<span class="rem-agenda-detail rem-strike">${escapeHtml(item.detail)}</span>` : ""}
          </div>
          ${item.time ? `<span class="rem-prop rem-strike">${escapeHtml(item.time)}</span>` : ""}
          <button type="button" class="rem-row-more" data-action="agenda-reveal" data-id="${escapeHtml(item.id)}" aria-label="Edit or remove ${escapeHtml(item.title)}">${UI_ICONS.more}</button>
        </div>
      </div>`;
    }
  }

  const content =
    items.length > 0
      ? `<div class="rem-progress"><span>Tasks done: ${doneCount} of ${items.length}</span><div class="rem-bar"><i style="width:${pct}%"></i></div></div>${groupsHtml}`
      : `<div class="rem-agenda-empty">
          <h3>Nothing scheduled. The day is yours.</h3>
          <p>Work items you share or add will appear here, grouped by category.</p>
        </div>`;

  return `<section class="card rem-agenda-card" aria-label="Work Agenda">
    <div class="rem-card-head">
      <h2>${ICONS.schedule}<span>Work Agenda</span></h2>
      <div class="rem-agenda-head-r">
        <span class="rem-muted">Today</span>
        <button type="button" class="rem-plus-btn" data-action="agenda-open-add" aria-label="Add Agenda Item">${UI_ICONS.plus}</button>
      </div>
    </div>
    ${content}
    <button type="button" class="rem-additem-btn" data-action="agenda-open-add">${UI_ICONS.plus}<span>Add Item</span></button>
  </section>`;
}

export function workNoteCardHtml(
  local: RemindersLocalState,
  day: string,
  wide = false,
): string {
  const note: LocalNote | undefined = local.notes[day];
  const body = note?.body ?? "";
  const photos = note?.photos ?? [];
  const canAddMore = photos.length < MAX_NOTE_PHOTOS;

  let statusHtml = '<span class="rem-save-idle">Notes save automatically as you type</span>';
  if (note && (body.length > 0 || photos.length > 0)) {
    if (note.dirty || !note.syncedAt) {
      statusHtml = `<span class="rem-save-pending">${UI_ICONS.clock}Saved on phone · will sync</span>`;
    } else {
      statusHtml = `<span class="rem-save-synced">${UI_ICONS.cloud}Synced · ${escapeHtml(formatSyncTime(note.syncedAt))}</span>`;
    }
  }

  const thumbs = photos
    .map(
      (p, i) => `<div class="rem-thumb">
        ${attachmentThumbHtml(p, day, photos)}
        <button type="button" class="rem-thumb-del" data-action="note-remove-photo" data-day="${escapeHtml(day)}" data-photo-id="${escapeHtml(p.id)}" aria-label="${attachmentKind(p) === "image" ? "Remove Photo" : "Remove File " + escapeHtml(attachmentInfo(p, i).name)}">${UI_ICONS.x}</button>
      </div>`,
    )
    .join("");

  return `<section class="card rem-note-card" aria-label="Work Notes">
    ${wide ? `<div class="kicker">${escapeHtml(formatDateHeading(day))}</div>` : ""}
    <div class="rem-card-head">
      <h2>${UI_ICONS.pen}<span>Work Notes</span></h2>
      <div class="rem-note-actions">
        <button type="button" class="rem-icon-btn" data-action="note-focus" aria-label="Write Note">${UI_ICONS.pen}</button>
        <button type="button" class="rem-icon-btn" data-action="note-pick-photo" ${canAddMore ? "" : "disabled"} aria-label="Add Photos">${UI_ICONS.photo}</button>
        <input type="file" id="work-note-photo-input" data-action="note-photo-input" data-day="${escapeHtml(day)}" accept="image/*" multiple hidden />
      </div>
    </div>
    <div class="rem-media">
      <div class="rem-media-head">
        <span>${UI_ICONS.photo}Media</span>
        <span class="rem-muted">Photos: ${photos.length} of ${MAX_NOTE_PHOTOS}</span>
      </div>
      <div class="rem-media-foot">
        <p>Add up to 10 photos, scans, or files to this note.</p>
        <button type="button" class="rem-add-file" data-action="note-pick-file" ${canAddMore ? "" : "disabled"} aria-label="Add Files">Add Files</button>
        <input type="file" id="work-note-file-input" data-action="note-file-input" data-day="${escapeHtml(day)}" multiple hidden />
      </div>
      ${
        photos.length > 0 || canAddMore
          ? `<div class="rem-thumbs">${thumbs}${
              canAddMore
                ? `<button type="button" class="rem-thumb-add" data-action="note-pick-photo" aria-label="Add Photo">${UI_ICONS.plus}</button>`
                : ""
            }</div>`
          : ""
      }
    </div>
    ${noteToolbarHtml()}
    ${noteEditorHtml(body, day, wide ? 10 : 5)}
    <div class="rem-save-bar" id="work-note-save-bar">
      ${statusHtml}
      <span class="rem-muted">Daily Note</span>
    </div>
  </section>`;
}

export function previousNotesCardHtml(
  local: RemindersLocalState,
  today: string,
  selectedDay: string,
  wide = false,
): string {
  const daysSet = new Set<string>([today, ...Object.keys(local.notes)]);
  const sortedDays = [...daysSet]
    .filter((d) => d === today || (local.notes[d]?.body?.trim().length ?? 0) > 0 || (local.notes[d]?.photos?.length ?? 0) > 0)
    .sort((a, b) => b.localeCompare(a))
    .slice(0, wide ? 4 : 5);

  const datePicker = `<label class="rem-date-pick">
    <span>Choose Date</span>
    <input type="date" data-action="note-date-pick" value="${escapeHtml(selectedDay)}" aria-label="Choose note date" />
  </label>`;

  if (wide) {
    const chips = sortedDays
      .map((d) => {
        const label = d === today ? "Today" : formatShortDate(d);
        const on = d === selectedDay ? "selected" : "";
        return `<button type="button" class="rem-day-chip ${on}" data-action="note-select-day" data-day="${escapeHtml(d)}"><b>${escapeHtml(label)}</b><span>${escapeHtml(d === today ? formatShortDate(d) : d.slice(0, 4))}</span></button>`;
      })
      .join("");
    return `<section class="card rem-history-card" aria-label="Past Notes">
      <div class="rem-card-head">
        <h3>Past Notes</h3>
        ${datePicker}
      </div>
      <div class="rem-past-chips">${chips}</div>
    </section>`;
  }

  const rows = sortedDays
    .filter((d) => d !== selectedDay)
    .slice(0, 3)
    .map((d) => {
      const n = local.notes[d];
      const preview = n?.body?.trim() || "No text yet.";
      const pCount = n?.photos?.length ?? 0;
      const [y, m, dayNum] = d.split("-").map(Number);
      const mon = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short" }).format(new Date(Date.UTC(y, m - 1, dayNum, 12)));
      return `<button type="button" class="rem-prev-row" data-action="note-select-day" data-day="${escapeHtml(d)}">
        <span class="rem-prev-day"><small>${escapeHtml(mon)}</small><b>${dayNum}</b></span>
        <span class="rem-prev-body">
          <b><span>${escapeHtml(formatDateHeading(d))}</span>${pCount > 0 ? `<small>Photos: ${pCount}</small>` : ""}</b>
          <span class="rem-prev-text">${n?.body?.trim() ? noteBodyHtml(n.body) : escapeHtml(preview)}</span>
        </span>
        <span class="rem-chev">›</span>
      </button>`;
    })
    .join("");

  return `<section class="card rem-history-card" aria-label="Previous Notes">
    <div class="rem-card-head">
      <h3>Previous Notes</h3>
      ${datePicker}
    </div>
    ${rows || '<div class="rem-subnote">Your saved daily notes will appear here.</div>'}
  </section>`;
}

export function reminderDetailCardHtml(
  snapshot: Snapshot,
  local: RemindersLocalState,
  reminderId: string,
): string {
  const { allItems } = mergeReminders(snapshot, local);
  const item = allItems.find((r) => r.id === reminderId);
  if (!item) return "";
  return `<section class="card rem-detail-card" aria-label="Reminder Detail">
    <div class="kicker">Apple Reminders · ${escapeHtml(item.list)}</div>
    <h2 class="rem-detail-title">${escapeHtml(item.title)}</h2>
    <div class="rem-detail-grid">
      <div><span>Due</span><b>${escapeHtml(item.dueLabel || "No due date")}</b></div>
      <div><span>List</span><b>${listBadge(item.list)}</b></div>
      ${item.repeat ? `<div><span>Repeat</span><b class="rem-repeat">${UI_ICONS.repeat}${escapeHtml(item.repeat)}</b></div>` : ""}
    </div>
    ${item.creationId && item.notes ? `<p class="rem-explain rem-created-notes">${escapeHtml(item.notes)}</p>` : ""}
    ${item.creationId ? `<div class="rem-pending-box">${UI_ICONS.clock}<span>Adding to Apple Reminders</span></div>${item.creationEditable ? `<div class="rem-created-actions">
      <button type="button" class="text-btn" data-action="created-edit" data-id="${escapeHtml(item.creationId)}">Edit</button>
      <button type="button" class="text-btn rem-created-remove" data-action="created-remove" data-id="${escapeHtml(item.creationId)}">Remove</button>
    </div>` : ""}` : `
    <button type="button" class="btn rem-complete-btn" data-action="rem-toggle" data-id="${escapeHtml(item.id)}">
      ${item.completed ? "Mark As Not Completed" : "Mark As Completed"}
    </button>
    <p class="rem-explain">Checking this off saves it on your phone and queues the change. Apple Reminders updates at the next sync.</p>
    ${
      item.pendingSync
        ? `<div class="rem-pending-box">${UI_ICONS.clock}<span>Saved on phone · will sync</span></div>`
        : ""
    }
    `}
    <button type="button" class="text-btn rem-back-note" data-action="rem-clear-select">Back To Work Notes</button>
  </section>`;
}

export function agendaFormHtml(form: AgendaFormState, day: string, wide: boolean): string {
  const groups: { id: WorkGroup; label: string }[] = [
    { id: "your_tasks", label: "Your Tasks" },
    { id: "track", label: "Track" },
    { id: "general", label: "General" },
  ];
  const title = form.mode === "edit" ? "Edit Agenda Item" : "Add Agenda Item";
  const submitLabel = form.mode === "edit" ? "Save Changes" : "Add Item";
  return `<div class="rem-form-layer ${wide ? "wide" : ""}">
    <button type="button" class="rem-dim" data-action="agenda-close-form" aria-label="Close Form"></button>
    <form class="rem-form ${wide ? "wide" : ""}" data-action="agenda-submit-form" role="dialog" aria-modal="true" aria-label="${title}">
      <button type="button" class="grab" aria-label="Close" title="Close"></button>
      <div class="rem-form-top">
        <h2>${title}</h2>
        <button type="button" class="text-btn" data-action="agenda-close-form">Cancel</button>
      </div>
      <div class="rem-form-date">${escapeHtml(formatDateHeading(day))}</div>
      <label class="rem-field">
        <span class="rem-field-label">Title</span>
        <input class="rem-input" name="title" type="text" required value="${escapeHtml(form.title)}" placeholder="What needs to get done?" />
      </label>
      <label class="rem-field">
        <span class="rem-field-label">Time <span>Optional</span></span>
        <input class="rem-input" name="time" type="text" value="${escapeHtml(form.time)}" placeholder="e.g. 1400" />
      </label>
      <div class="rem-field">
        <span class="rem-field-label">Group</span>
        <div class="rem-pick" role="radiogroup" aria-label="Group">
          ${groups
            .map(
              (g) => `<button type="button" class="${form.group === g.id ? "on" : ""}" data-action="agenda-pick-group" data-group="${g.id}" aria-pressed="${form.group === g.id ? "true" : "false"}">${g.label}</button>`,
            )
            .join("")}
        </div>
        <input type="hidden" name="group" value="${escapeHtml(form.group)}" />
      </div>
      <label class="rem-field">
        <span class="rem-field-label">Details <span>Optional</span></span>
        <textarea class="rem-input rem-input-detail" name="details" rows="3" placeholder="Location, building, or notes">${escapeHtml(form.details)}</textarea>
      </label>
      <button type="submit" class="btn rem-form-submit">${submitLabel}</button>
      <div class="rem-form-foot">Saved on this phone first, then synced and backed up.</div>
    </form>
  </div>`;
}

export function reminderFormHtml(form: ReminderFormState, wide: boolean): string {
  const title = form.clientId ? "Edit Reminder" : "Add Reminder";
  return `<div class="rem-form-layer ${wide ? "wide" : ""}">
    <button type="button" class="rem-dim" data-action="created-close" aria-label="Close Form"></button>
    <form class="rem-form ${wide ? "wide" : ""}" data-action="created-submit" role="dialog" aria-modal="true" aria-label="${title}">
      <button type="button" class="grab" aria-label="Close" title="Close"></button>
      <div class="rem-form-top">
        <h2>${title}</h2>
        <button type="button" class="text-btn" data-action="created-close">Cancel</button>
      </div>
      <div class="rem-form-date">${escapeHtml(formatDateHeading(form.day))} · Reminders</div>
      <label class="rem-field">
        <span class="rem-field-label">Title</span>
        <input class="rem-input" name="title" type="text" required maxlength="500" value="${escapeHtml(form.title)}" placeholder="What should I remind you about?" />
      </label>
      <label class="rem-field">
        <span class="rem-field-label">Time <span>Optional</span></span>
        <input class="rem-input" name="time" type="time" value="${escapeHtml(form.time)}" />
      </label>
      <label class="rem-field">
        <span class="rem-field-label">Notes <span>Optional</span></span>
        <textarea class="rem-input rem-input-detail" name="notes" rows="3" maxlength="10000" placeholder="Add notes">${escapeHtml(form.notes)}</textarea>
      </label>
      <button type="submit" class="btn rem-form-submit">${form.clientId ? "Save Changes" : "Add Reminder"}</button>
      <div class="rem-form-foot">Saved on this phone first, then added to Apple Reminders.</div>
    </form>
  </div>`;
}

export function undoToastHtml(toast: UndoToastState | null, wide: boolean): string {
  if (!toast) return "";
  return `<div class="rem-toast glass ${wide ? "wide" : ""}" role="status" aria-live="polite">
    <div class="rem-toast-body">
      <b>${escapeHtml(toast.title)} removed</b>
      <span>${escapeHtml(toast.subtitle)}</span>
    </div>
    <button type="button" data-action="agenda-undo" data-id="${escapeHtml(toast.id)}" data-source="${toast.source}">Undo</button>
  </div>`;
}

export function remindersFoldedPane(
  snapshot: Snapshot,
  local: RemindersLocalState,
  ui: RemindersUiState,
): string {
  return `${remindersHeaderHtml(snapshot)}
    ${todaysRemindersCardHtml(snapshot, local, ui)}
    ${workAgendaCardHtml(snapshot, local, ui)}
    ${workNoteCardHtml(local, ui.selectedDay, false)}
    ${previousNotesCardHtml(local, snapshot.today.date, ui.selectedDay, false)}
    ${undoToastHtml(ui.toast, false)}
    ${ui.form ? agendaFormHtml(ui.form, ui.selectedDay, false) : ""}
    ${ui.reminderForm ? reminderFormHtml(ui.reminderForm, false) : ""}`;
}

export function remindersWideScreen(
  snapshot: Snapshot,
  local: RemindersLocalState,
  ui: RemindersUiState,
): string {
  const right = ui.selectedReminderId
    ? reminderDetailCardHtml(snapshot, local, ui.selectedReminderId) || workNoteCardHtml(local, ui.selectedDay, true)
    : workNoteCardHtml(local, ui.selectedDay, true);
  return `<div class="screen" data-tab="reminders">
    <div class="panes split-reminders">
      <div class="pane left" data-scroll="left">
        ${remindersHeaderHtml(snapshot, true)}
        ${todaysRemindersCardHtml(snapshot, local, ui)}
        ${workAgendaCardHtml(snapshot, local, ui)}
        ${previousNotesCardHtml(local, snapshot.today.date, ui.selectedDay, true)}
      </div>
      <div class="pane right" data-scroll="right">
        ${right}
      </div>
    </div>
    ${undoToastHtml(ui.toast, true)}
    ${ui.form ? agendaFormHtml(ui.form, ui.selectedDay, true) : ""}
    ${ui.reminderForm ? reminderFormHtml(ui.reminderForm, true) : ""}
  </div>`;
}

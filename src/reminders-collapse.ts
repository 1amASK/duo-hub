import { formatSyncTime, type RemindersLocalState } from "./reminders-store";

export type ReminderSectionId = "today" | "agenda" | "notes" | "previous";
const KEY = "duo-hub-reminders-collapsed";
const ids: ReminderSectionId[] = ["today", "agenda", "notes", "previous"];
let memory: Partial<Record<ReminderSectionId, boolean>> | null = null;

function readState(): Partial<Record<ReminderSectionId, boolean>> {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const out: Partial<Record<ReminderSectionId, boolean>> = {};
      for (const id of ids) if (parsed && parsed[id] === true) out[id] = true;
      memory = out;
    } else if (!memory) {
      memory = {};
    }
  } catch {
    memory ??= {};
  }
  return memory;
}

function writeState(state: Partial<Record<ReminderSectionId, boolean>>): void {
  memory = state;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Keep the in-memory state when device storage is unavailable.
  }
}

const timers = new WeakMap<HTMLElement, number>();

function apply(section: HTMLElement, collapsed: boolean, animate: boolean): void {
  const body = section.querySelector<HTMLElement>(":scope > .rem-collapse");
  const button = section.querySelector<HTMLButtonElement>("[data-action='rem-section-toggle']");
  if (!body || !button) return;
  const previous = timers.get(body);
  if (previous !== undefined) window.clearTimeout(previous);
  section.classList.toggle("rem-section-collapsed", collapsed);
  button.setAttribute("aria-expanded", collapsed ? "false" : "true");
  const summary = section.querySelector<HTMLElement>(".rem-section-summary");
  if (summary) summary.hidden = !collapsed;
  body.inert = collapsed;
  if (animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    body.classList.add("animating");
    timers.set(body, window.setTimeout(() => {
      body.classList.remove("animating");
      timers.delete(body);
    }, 280));
  } else {
    body.classList.remove("animating");
  }
  body.classList.toggle("collapsed", collapsed);
}

export function setReminderSectionCollapsed(root: HTMLElement, id: ReminderSectionId, collapsed: boolean, animate = true): void {
  const state = { ...readState() };
  if (collapsed) state[id] = true;
  else delete state[id];
  writeState(state);
  root.querySelectorAll<HTMLElement>("[data-rem-section]").forEach((section) => {
    if (section.dataset.remSection === id) apply(section, collapsed, animate);
  });
}

export function toggleReminderSection(root: HTMLElement, id: ReminderSectionId): void {
  setReminderSectionCollapsed(root, id, !readState()[id]);
}

export function noteSummary(local: RemindersLocalState, day: string): string {
  const note = local.notes[day];
  if (!note || (!note.body && note.photos.length === 0)) return "No note yet";
  if (note.dirty || !note.syncedAt) return "Saved on phone · will sync";
  return "Synced · " + formatSyncTime(note.syncedAt);
}

export function updateNoteSectionSummary(local: RemindersLocalState, day: string): void {
  const el = document.querySelector<HTMLElement>("[data-rem-section='notes'] .rem-section-summary");
  if (el) el.textContent = noteSummary(local, day);
}

export function decorateReminderSections(root: HTMLElement, local: RemindersLocalState, day: string): void {
  const state = readState();
  const sections: [ReminderSectionId, string][] = [
    ["today", ".rem-card"],
    ["agenda", ".rem-agenda-card"],
    ["notes", ".rem-note-card"],
    ["previous", ".rem-history-card"],
  ];
  for (const [id, selector] of sections) {
    root.querySelectorAll<HTMLElement>(selector).forEach((section) => {
      if (section.dataset.remSection) return;
      const head = section.querySelector<HTMLElement>(":scope > .rem-card-head");
      const heading = head?.querySelector<HTMLElement>("h2, h3");
      if (!head || !heading) return;

      let summaryText = "";
      if (id === "today") {
        const n = section.querySelectorAll(".rem-row").length;
        summaryText = n === 0 ? "No reminders due" : n + " due";
      } else if (id === "agenda") {
        const rows = [...section.querySelectorAll(".rem-agenda-row")];
        const done = rows.filter((r) => r.classList.contains("done")).length;
        summaryText = rows.length === 0 ? "No tasks" : "Tasks done: " + done + " of " + rows.length;
      } else if (id === "notes") {
        summaryText = noteSummary(local, day);
      } else {
        const previous = new Set(Object.keys(local.notes).filter((d) => d !== day));
        summaryText = previous.size === 0 ? "No previous notes" : previous.size + (previous.size === 1 ? " note" : " notes");
      }

      section.dataset.remSection = id;
      const body = document.createElement("div");
      body.className = "rem-collapse";
      body.id = "rem-section-" + id;
      const inner = document.createElement("div");
      inner.className = "rem-collapse-inner";
      body.appendChild(inner);
      for (const child of [...section.childNodes]) {
        if (child !== head) inner.appendChild(child);
      }
      // Keep the leading date kicker above the header when expanded; it is collapsed with the body.
      section.appendChild(body);

      const button = document.createElement("button");
      button.type = "button";
      button.className = "rem-section-toggle";
      button.dataset.action = "rem-section-toggle";
      button.dataset.section = id;
      button.setAttribute("aria-controls", body.id);
      const label = document.createElement("span");
      label.className = "rem-section-label";
      while (heading.firstChild) label.appendChild(heading.firstChild);
      button.appendChild(label);
      const summary = document.createElement("span");
      summary.className = "rem-section-summary";
      summary.textContent = summaryText;
      button.appendChild(summary);
      const chevron = document.createElement("span");
      chevron.className = "rem-section-chevron";
      chevron.setAttribute("aria-hidden", "true");
      chevron.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
      button.appendChild(chevron);
      heading.classList.add("rem-section-heading");
      heading.appendChild(button);
      head.classList.add("rem-collapsible-head");

      head.addEventListener("click", (event) => {
        const target = event.target as HTMLElement;
        if (target.closest("button, input, label, a, select, textarea")) return;
        toggleReminderSection(root, id);
      });
      apply(section, Boolean(state[id]), false);
    });
  }
}

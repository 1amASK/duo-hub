import { currentWeather, fallbackWeatherSummary, refreshWeather, setWeatherListener, weatherCondition, weatherDegrees, weatherOffline, weatherUpdatedLabel } from "./live-weather";
import { calendarReferenceDate, calendarTime, eventsOnDay, nextDate, selectCalendar, setLiveCalendarListener, withCalendar, type StoredCalendarSnapshot } from "./calendar-snapshot";
import { applyNoteOp, bindNoteEditor, readEditorBody } from "./note-editor";
import "./styles.css";
import "./attachment-viewer.css";
import { closeAttachmentViewer, openAttachmentViewer } from "./attachment-viewer";
import { MAX_ATTACHMENT_DATA_CHARS } from "./attachment-data";
import { glanceDetailHtml, glanceListHtml } from "./glance";
import {
  editCreation, editableCreation, matchCreatedReminders, newCreation, reminderDue,
  removeCreation, syncCreatedReminders, todayPacific, type CreatedReminder,
} from "./created-reminders";
import {
  decorateReminderSections, setReminderSectionCollapsed, toggleReminderSection,
  updateNoteSectionSummary, type ReminderSectionId,
} from "./reminders-collapse";
import { budgetPaceFacts, moneyInsights } from "./analysis";
import { isScheduleChecked, toggleScheduleCheck } from "./checks";
import {
  budgetStatusText,
  budgetTone,
  challengeIsOverdue,
  formatChallenge,
  prescriptionLines,
  restChipText,
  scheduleLongDetail,
  scheduleShortTitle,
  supersetMeta,
  tspDisplayName,
} from "./display";
import {
  accountTitle,
  clampPercent,
  escapeHtml,
  formatAccountBalance,
  formatMoney,
  formatMoneyExact,
} from "./format";
import { glyphSvg, sectionTone } from "./glyphs";
import { ICONS, UI_ICONS } from "./icons";
import {
  MAX_NOTE_PHOTOS,
  compressPhotoFile,
  flushDirtyChanges,
  formatSyncTime,
  loadLocalRemindersState,
  newId,
  pullRemoteState,
  pushManualItemToRemote,
  pushNoteToRemote,
  pushOverrideToRemote,
  pushReminderCheckToRemote,
  registerCreatedRemindersSource,
  saveLocalRemindersState,
  type RemindersLocalState,
} from "./reminders-store";
import {
  mergeReminders,
  mergeWorkAgenda,
  previewRemindersForToday,
  remindersFoldedPane,
  remindersWideScreen,
  type RemindersUiState,
} from "./reminders-ui";
import { isStandaloneDisplay, loadSnapshot } from "./load";
import { billDueStatus, formatReadableDate, groupUpcoming, recentTransactions, type UpcomingItem } from "./money";
import { bindChartScrub, budgetDonutHtml, netWorthChartHtml } from "./chart";
import { getRestTimer, restTimerHtml, startRestTimer, stopRestTimer } from "./timer";
import { changeTimerSoundSetting, setTimerSoundSettings } from "./timer-sound";
import { pollLiveReminders, setLiveRemindersListener, withSelectedReminders, type StoredRemindersSnapshot } from "./reminders-snapshot";
import type { RemindersSection } from "./types";
import { discardSheetScrollLocks,  afterSheetRender, beforeSheetRender } from "./sheet-scroll";
import {
  getSegmentTimer,
  pauseSegmentTimer,
  resetSegmentTimer,
  resumeSegmentTimer,
  segmentButtonHtml,
  segmentSpec,
  segmentTimerHtml,
  startSegmentTimer,
  stopSegmentTimer,
} from "./segment-timer";
import {
  readPaneScrolls,
  readSelection,
  scrollKey,
  writePaneScrolls,
  writeSelection,
  type HubSelection,
  type SettingsCategory,
  type TodayCard,
} from "./persist";
import { applyHighContrast, applyTextSize, hapticCheck, readSettings, writeSettings, type HubSettings } from "./settings";
import { readCheckedSets, toggleCheckedSet } from "./sets";
import { bindSwipe, isSwipeDragging } from "./swipe";
import { applyThemePreference } from "./theme";
import {
  classifyDayBlocks,
  formatLongDate,
  formatMoneyUpdated,
  formatMonthTitle,
  formatUpdatedStamp,
  parseHhmm,
  staleLevel,
  zonedClock,
} from "./time";
import type {
  ClassifiedBlock,
  Exercise,
  ScheduleDetailSections,
  MoneyView,
  Reminder,
  Snapshot,
  TabId,
  ThemePreference,
  Workout,
} from "./types";

const TABS: { id: TabId; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "workouts", label: "Workouts" },
  { id: "schedule", label: "Schedule" },
  { id: "reminders", label: "Reminders" },
  { id: "money", label: "Money" },
  { id: "settings", label: "Settings" },
];

const MONEY_VIEWS: { id: MoneyView; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "transactions", label: "Transactions" },
  { id: "upcoming", label: "Upcoming" },
  { id: "accounts", label: "Accounts" },
];

const SETTINGS_CATEGORIES: { id: SettingsCategory; label: string; hint: string }[] = [
  { id: "appearance", label: "Appearance", hint: "Light, Dark, or System" },
  { id: "haptics", label: "Haptics", hint: "On check-off and tab swipe" },
  { id: "text", label: "Text Size", hint: "Default" },
  { id: "tab", label: "Default Tab", hint: "Today" },
  { id: "freshness", label: "Data Freshness", hint: "Per source" },
  { id: "grok", label: "Open Grok", hint: "grok.com" },
  { id: "signout", label: "Sign Out", hint: "" },
];

const WIDE_LANDSCAPE = "(min-width: 700px) and (orientation: landscape)";

type SheetState =
  | { kind: "exercise"; name: string; rounds: number; group: string }
  | { kind: "today"; card: TodayCard }
  | { kind: "budget"; id: string; query: string; pendingOnly: boolean };

interface AppState {
  tab: TabId;
  settings: HubSettings;
  snapshot: Snapshot | null;
  issues: string[];
  loading: boolean;
  fromCache: boolean;
  refreshNotice: string | null;
  authRequired: boolean;
  error: string | null;
  moneyView: MoneyView;
  txQuery: string;
  txCategory: string | null;
  /** Budget row (money.lines id/name) opened from Spending Vs Budget; null for plain category chips. */
  txBudgetCategory: string | null;
  txPendingOnly: boolean;
  nwRange: 30 | 90;
  nwAnimated: boolean;
  sheet: SheetState | null;
  expandedSchedule: string | null;
  expandedStepsFull: Record<string, boolean>;
  bootstrapped: boolean;
  selection: HubSelection;
  settingsDetail: boolean;
  lastFocusEl: HTMLElement | null;
  remindersLocal: RemindersLocalState;
  remindersUi: RemindersUiState;
}

const storedSelection = readSelection();

const state: AppState = {
  tab: "today",
  settings: readSettings(),
  snapshot: null,
  issues: [],
  loading: true,
  fromCache: false,
  refreshNotice: null,
  authRequired: false,
  error: null,
  moneyView: storedSelection.moneyView,
  txQuery: "",
  txCategory: null,
  txBudgetCategory: null,
  txPendingOnly: false,
  nwRange: 90,
  nwAnimated: false,
  sheet: null,
  expandedSchedule: null,
  expandedStepsFull: {},
  bootstrapped: false,
  selection: storedSelection,
  settingsDetail: false,
  lastFocusEl: null,
  remindersLocal: {
    notes: {},
    manualItems: {},
    overrides: {},
    reminderChecks: {},
    lastSyncedAt: null,
    syncAvailable: true,
  },
  remindersUi: {
    selectedDay: "",
    selectedReminderId: null,
    shoppingOpen: false,
    upcomingOpen: false,
    swipedRowId: null,
    form: null,
    toast: null,
  },
};

const rootElement = document.querySelector<HTMLDivElement>("#app");
if (!rootElement) throw new Error("Missing #app");
const root = rootElement;
bindNoteEditor(root);

applyThemePreference(state.settings.theme);
applyTextSize(state.settings.textSize);
applyHighContrast(state.settings.highContrast);

function isTab(value: string): value is TabId {
  return value === "today" || value === "workouts" || value === "schedule" || value === "reminders" || value === "money" || value === "settings";
}

function isWide(): boolean {
  return window.matchMedia(WIDE_LANDSCAPE).matches;
}

function tabFromHash(): TabId | null {
  const hash = location.hash.replace(/^#\/?/, "");
  return isTab(hash) ? hash : null;
}

function defaultOpenTab(): TabId {
  if (state.settings.defaultTab === "automatic") return "today";
  return state.settings.defaultTab;
}

function persistSelection(): void {
  state.selection.moneyView = state.moneyView;
  writeSelection(state.selection);
}

interface PaneScroll {
  tab: string;
  wide: boolean;
  view: string;
  detail: string;
  top: number;
}

const paneScrolls = new Map<string, PaneScroll>();

function rememberPaneScrolls(): Record<string, PaneScroll> {
  const current: Record<string, PaneScroll> = {};
  root.querySelectorAll<HTMLElement>("[data-scroll]").forEach((node) => {
    const view = node.dataset.scrollView;
    if (!view) return;
    const value: PaneScroll = {
      tab: node.dataset.scrollTab ?? state.tab,
      wide: node.dataset.scrollWide === "true",
      view,
      detail: node.dataset.scrollDetail ?? "",
      top: node.scrollTop,
    };
    current[node.dataset.scroll ?? ""] = value;
    paneScrolls.set(view, value);
  });
  return current;
}

function persistCurrentScrolls(): void {
  const saved = readPaneScrolls();
  root.querySelectorAll<HTMLElement>("[data-scroll]").forEach((node) => {
    const view = node.dataset.scrollView ?? scrollKey(state.tab, node.dataset.scroll ?? "main");
    saved[view] = node.scrollTop;
  });
  rememberPaneScrolls();
  writePaneScrolls(saved);
}

let resetTabRender = false;

function openTabFromSwitcher(tab: TabId): void {
  persistCurrentScrolls();
  const snapshot = state.snapshot;
  const sameTab = state.tab === tab;
  const outgoing: Record<string, number> = {};
  root.querySelectorAll<HTMLElement>("[data-scroll]").forEach((node) => {
    outgoing[node.dataset.scroll ?? ""] = node.scrollTop;
  });
  const destination: Record<string, number> = {};
  for (const pane of ["main", "left", "right"]) {
    destination[pane] = sameTab
      ? outgoing[pane] ?? 0
      : paneScrolls.get(scrollKey(tab, pane))?.top ?? outgoing[pane] ?? 0;
  }

  state.tab = tab;
  state.sheet = null;
  state.settingsDetail = false;
  state.remindersUi.form = null;
  state.remindersUi.reminderForm = null;
  state.remindersUi.swipedRowId = null;
  root.querySelectorAll<HTMLDetailsElement>("details[open]").forEach((el) => { el.open = false; });

  switch (tab) {
    case "today":
      state.selection.todayCard = snapshot ? todayCards(snapshot)[0] ?? "weather" : "weather";
      break;
    case "workouts":
      state.selection.exercise = snapshot ? allExercises(snapshot.today.workout)[0]?.exercise.name ?? null : null;
      break;
    case "schedule":
      state.selection.scheduleDate = snapshot?.today.date ?? null;
      state.selection.scheduleStart = null;
      state.selection.scheduleLabel = null;
      state.expandedSchedule = null;
      state.expandedStepsFull = {};
      break;
    case "reminders":
      state.remindersUi.selectedDay = snapshot?.today.date ?? state.remindersUi.selectedDay;
      state.remindersUi.selectedReminderId = null;
      state.remindersUi.shoppingOpen = false;
      state.remindersUi.upcomingOpen = false;
      break;
    case "money":
      state.moneyView = "overview";
      state.txQuery = "";
      state.txCategory = null;
      state.txBudgetCategory = null;
      state.txPendingOnly = false;
      break;
    case "settings":
      state.selection.settingsCategory = "appearance";
      break;
  }

  for (const [key, value] of paneScrolls) {
    if (value.tab === tab) paneScrolls.set(key, { ...value, top: 0 });
  }
  const persisted = readPaneScrolls();
  for (const key of Object.keys(persisted)) {
    if (key.startsWith(tab + ":")) persisted[key] = 0;
  }
  writePaneScrolls(persisted);
  persistSelection();
  const next = "#" + "/" + tab;
  if (location.hash !== next) history.replaceState(null, "", next);

  discardSheetScrollLocks();
  resetTabRender = true;
  try {
    render();
  } finally {
    resetTabRender = false;
  }
  if (window.scrollX || window.scrollY) window.scrollTo(0, 0);

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  root.querySelectorAll<HTMLElement>("[data-scroll]").forEach((node) => {
    const start = destination[node.dataset.scroll ?? ""] ?? 0;
    if (!reduced && start > 0) {
      node.scrollTop = start;
      node.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      node.scrollTop = 0;
    }
  });
}

function setTab(tab: TabId): void {
  persistCurrentScrolls();
  state.tab = tab;
  state.sheet = null;
  state.settingsDetail = false;
  const next = `#/${tab}`;
  if (location.hash !== next) history.replaceState(null, "", next);
  render();
}

function persistSettings(): void {
  writeSettings(state.settings);
  applyThemePreference(state.settings.theme);
  applyTextSize(state.settings.textSize);
}


function nextRefreshLabel(): string {
  const mins = zonedClock().minutes;
  if (mins < 4 * 60 + 15) return "4:15 AM PT";
  if (mins < 6 * 60 + 50) return "6:50 AM PT";
  if (mins < 21 * 60 + 50) return "9:50 PM PT";
  return "4:15 AM PT tomorrow";
}

function refreshNoticeBanner(): string {
  if (!state.refreshNotice) return "";
  return `<div class="refresh-banner" role="status"><span>${escapeHtml(state.refreshNotice)} Next scheduled refresh: ${escapeHtml(nextRefreshLabel())}.</span><button type="button" data-action="reload">Retry</button></div>`;
}

function staleBanner(snapshot: Snapshot): string {
  const notice = refreshNoticeBanner();
  const level = staleLevel(snapshot.generatedAt);
  if (level === "fresh" && state.issues.length === 0 && !state.fromCache) return notice;
  const stamp = formatUpdatedStamp(snapshot.generatedAt);
  if (level === "stale") {
    return `${notice}<div class="banner stale" role="status">Showing data from ${escapeHtml(stamp.replace(/^Updated /, ""))}. Refresh when you are back online.</div>`;
  }
  if (level === "aging" || state.fromCache) {
    return `${notice}<div class="banner" role="status">Showing data from ${escapeHtml(stamp.replace(/^Updated /, ""))}.</div>`;
  }
  if (state.issues.length > 0) {
    return `${notice}<div class="banner" role="status">Some data fields were skipped while reading the latest update.</div>`;
  }
  return notice;
}

function updatedMeta(snapshot: Snapshot, extra?: string): string {
  const level = staleLevel(snapshot.generatedAt);
  const note = extra ? ` · ${escapeHtml(extra)}` : "";
  return `<span class="dot ${level === "fresh" ? "" : level}"></span>${escapeHtml(formatUpdatedStamp(snapshot.generatedAt))}${note}`;
}

function chipsHtml(workout: Workout): string {
  const chips = [...workout.chips];
  const warmup = workout.warmupBlock?.time ?? workout.warmup;
  const cooldown = workout.cooldownBlock?.time ?? workout.cooldown;
  if (warmup) chips.push({ label: "Warm-up", value: warmup });
  if (cooldown) chips.push({ label: "Cool-down", value: cooldown });
  return `<div class="chips">${chips
    .map((chip) => `<span class="chip">${escapeHtml(chip.label)}: <b>${escapeHtml(chip.value)}</b></span>`)
    .join("")}</div>`;
}

function monthWord(month: string): string {
  return formatMonthTitle(month).split(" ")[0] ?? month;
}

type TodayCardMode = "plain" | "select" | "sheet";

function todayCardAction(card: TodayCard, mode: TodayCardMode): string {
  if (mode === "select") return ` data-action="today-card" data-card="${card}"`;
  if (mode === "sheet") return ` data-action="today-sheet" data-card="${card}" role="button" tabindex="0"`;
  return "";
}

function cardChevron(mode: TodayCardMode): string {
  return mode === "sheet" ? `<span class="chev" aria-hidden="true">›</span>` : "";
}

function budgetCard(snapshot: Snapshot, mode: TodayCardMode = "plain"): string {
  const money = snapshot.money;
  const scale = Math.max(money.cap, money.target, money.spent, 1);
  const status = budgetStatusText(money.spent, money.target, money.cap);
  const tone = budgetTone(money.spent, money.target, money.cap);
  const selected = mode === "select" && state.selection.todayCard === "budget" ? "selected" : "";
  const tap = mode === "sheet" ? "tappable" : "";
  return `<div class="card budget-card ${selected} ${tap}"${todayCardAction("budget", mode)}>
    <div class="row-between"><div class="kicker">Money · ${escapeHtml(monthWord(money.month))} Budget</div><div class="small">Day ${escapeHtml(String(money.dayOfMonth ?? ""))} of ${escapeHtml(String(money.daysInMonth ?? ""))}</div></div>
    <div class="amt stat">${escapeHtml(formatMoneyExact(money.spent))} <small>spent</small></div>
    <div class="mbar">
      <div class="spent ${tone}" style="width:${clampPercent((money.spent / scale) * 100)}%"></div>
      <div class="mk" style="left:${clampPercent((money.target / scale) * 100)}%"></div>
      <div class="mk cap" style="left:${Math.min(clampPercent((money.cap / scale) * 100), 99.6)}%"></div>
    </div>
    <div class="legend"><span>Target ${escapeHtml(formatMoneyExact(money.target))}</span><span>Cap ${escapeHtml(formatMoneyExact(money.cap))}</span></div>
    <div class="status-row"><div class="status ${tone}"><span class="dot"></span>${escapeHtml(status)}</div>${cardChevron(mode)}</div>
  </div>`;
}

function effectiveWeather(snapshot: Snapshot): Snapshot["today"]["weather"] {
  const live = currentWeather();
  const base = snapshot.today.weather;
  if (!live) {
    if (!base) return undefined;
    return { ...base, summary: fallbackWeatherSummary(base.summary) };
  }
  return {
    high: weatherDegrees(live.high),
    low: weatherDegrees(live.low),
    summary: weatherCondition(live.code).text,
    hourly: base?.hourly,
  };
}

function weatherIcon(): string {
  const live = currentWeather();
  return live ? weatherCondition(live.code).icon : "☀";
}

function currentWeatherLine(): string {
  const live = currentWeather();
  return live ? '<div class="weather-current title3">' + escapeHtml(weatherDegrees(live.temperature) + " now") + "</div>" : "";
}

function weatherUpdated(): string {
  const live = currentWeather();
  return live ? '<div class="small weather-updated">' + escapeHtml(weatherUpdatedLabel(live)) + "</div>" : "";
}

function calendarCard(snapshot: Snapshot, dates: string[]): string {
  const calendar = snapshot.today.calendar;
  if (!calendar) return "";
  const today = calendarReferenceDate(snapshot);
  const tomorrow = nextDate(today);
  const covered = [...new Set(dates)].filter((d) => d === today || d === tomorrow);
  if (!covered.length) return "";
  const rows = covered.map((day) => {
    const label = day === today ? "Today" : "Tomorrow";
    const events = eventsOnDay(calendar, day);
    if (!events.length) {
      return '<div class="li"><div class="grow"><div class="s">' + (day === today ? "No calendar events today." : "No calendar events tomorrow.") + "</div></div></div>";
    }
    return events.map((e) =>
      '<div class="li calendar-event" data-calendar-id="' + escapeHtml(e.id) + '"><div class="grow">' +
      '<div class="n">' + escapeHtml(e.title) + '</div><div class="s">' +
      escapeHtml([label, calendarTime(e, day), e.location, e.calendar].filter(Boolean).join(" · ")) +
      "</div></div></div>"
    ).join("");
  }).join("");
  return '<section class="calendar-section" aria-label="Calendar"><div class="hdr"><span>Calendar</span></div><div class="group">' + rows + "</div></section>";
}

function todayCalendar(snapshot: Snapshot): string {
  const today = calendarReferenceDate(snapshot);
  return calendarCard(snapshot, [today, nextDate(today)]);
}

function weatherLine(snapshot: Snapshot): string {
  const weather = effectiveWeather(snapshot);
  if (!weather) return "";
  const high = weather.high ? `High ${weather.high}` : "";
  const low = weather.low ? `Low ${weather.low}` : "";
  return [high, low].filter(Boolean).join(" · ");
}

function weatherCard(snapshot: Snapshot, mode: TodayCardMode = "plain"): string {
  const weather = effectiveWeather(snapshot);
  if (!weather) return "";
  const selected = mode === "select" && state.selection.todayCard === "weather" ? "selected" : "";
  const tap = mode === "sheet" ? "tappable" : "";
  return `<div class="card weather-card ${selected} ${tap}"${todayCardAction("weather", mode)}><div class="weather-icon" aria-hidden="true">${escapeHtml(weatherIcon())}</div><div class="grow">
    <div class="kicker">Weather</div>
    ${currentWeatherLine()}<div class="title3">${escapeHtml(weatherLine(snapshot))}</div>
    ${weather.summary ? `<div class="sub">${escapeHtml(weather.summary)}</div>` : ""}${weatherUpdated()}
  </div>${cardChevron(mode)}</div>`;
}

function glanceCard(snapshot: Snapshot, mode: TodayCardMode = "plain"): string {
  if (!snapshot.today.glance) return "";
  const selected = mode === "select" && state.selection.todayCard === "glance" ? "selected" : "";
  const tap = mode === "sheet" ? "tappable" : "";

  return `<div class="card glance-card ${selected} ${tap}"${todayCardAction("glance", mode)}><div class="grow"><div class="kicker">Today At A Glance</div>${glanceListHtml(snapshot)}</div>${cardChevron(mode)}</div>`;
}

function durationPhrase(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (m === 0) return `${h} hr`;
  return `${h} hr ${m} min`;
}

function nextUpSubtitle(next: { phase: string; start: string; end: string | null }, clock: { minutes: number }): string {
  if (next.phase === "current") {
    const end = next.end ? parseHhmm(next.end) : null;
    if (end !== null && end > clock.minutes) return `Ends in ${durationPhrase(end - clock.minutes)}`;
    return "Happening now";
  }
  const start = parseHhmm(next.start);
  if (start === null) return "";
  const delta = start - clock.minutes;
  if (delta <= 0) return "Starting now";
  return `Starts in ${durationPhrase(delta)}`;
}

function nextUpRow(snapshot: Snapshot): string {
  const clock = zonedClock();
  const day = snapshot.schedule.days.find((item) => item.date === snapshot.today.date);
  const blocks = classifyDayBlocks(day?.blocks ?? [], snapshot.today.date, clock);
  const next = blocks.find((block) => block.phase === "current" || block.phase === "next") ?? blocks.find((block) => block.phase === "upcoming");
  if (!next) return "";
  const workoutish = (next.kind ?? "").toLowerCase().includes("workout") || next.label === snapshot.today.workout.name;
  const tab = workoutish ? "workouts" : "schedule";
  const subtitle = nextUpSubtitle(next, clock);
  return `<button class="nextup" type="button" data-action="tab" data-tab="${tab}">
    <div class="grow"><div class="n">Next Up · ${escapeHtml(next.timeLabel)} ${escapeHtml(scheduleShortTitle(next))}</div>${subtitle ? `<div class="s">${escapeHtml(subtitle)}</div>` : ""}</div>
    <span class="chev">›</span>
  </button>`;
}

function reminderRows(items: Reminder[]): string {
  return items
    .map((item) => `<div class="li"><span class="rdot"></span><div class="grow"><div class="n">${escapeHtml(item.title)}</div>${item.detail ? `<div class="s">${escapeHtml(item.detail)}</div>` : ""}</div></div>`)
    .join("");
}

function remindersSection(snapshot: Snapshot, mode: TodayCardMode = "plain"): string {
  const items = previewRemindersForToday(snapshot, state.remindersLocal);
  if (items.length === 0) {
    if (mode === "sheet") {
      return `<div class="hdr"><span>Reminders</span><button class="r" type="button" data-action="tab" data-tab="reminders">Open Reminders ›</button></div><div class="card tappable reminders-card"${todayCardAction("reminders", "sheet")}><div class="grow"><div class="n">No reminders due today or overdue.</div><div class="s">Open Reminders for work agenda and notes</div></div><span class="chev" aria-hidden="true">›</span></div>`;
    }
    if (mode === "select") {
      const selected = state.selection.todayCard === "reminders" ? "selected" : "";
      return '<div class="card today-pick ' + selected + '" data-action="today-card" data-card="reminders"><div class="kicker">Reminders</div><div class="body">No reminders due today or overdue.</div></div>';
    }
    return '<div class="hdr"><span>Reminders</span></div><div class="group"><div class="li"><div class="grow"><div class="s">No reminders due today or overdue.</div></div></div></div><button class="btn" type="button" data-action="tab" data-tab="reminders" style="margin-top:12px">Open Reminders</button>';
  }
  if (mode === "select") {
    const selected = state.selection.todayCard === "reminders" ? "selected" : "";
    return `<div class="card today-pick ${selected}" data-action="today-card" data-card="reminders"><div class="kicker">Reminders</div><div class="body">${escapeHtml(items[0]?.title ?? "")}</div><div class="sub">Next ${items.length} reminder${items.length === 1 ? "" : "s"}</div></div>`;
  }
  if (mode === "sheet") {
    return `<div class="hdr"><span>Reminders</span><button class="r" type="button" data-action="tab" data-tab="reminders">See All ›</button></div><div class="card tappable reminders-card"${todayCardAction("reminders", "sheet")}><div class="grow group-plain">${reminderRows(items)}</div><span class="chev" aria-hidden="true">›</span></div>`;
  }
  return `<div class="hdr"><span>Reminders</span></div><div class="group">${reminderRows(items)}</div><button class="btn" type="button" data-action="tab" data-tab="reminders" style="margin-top:12px">Open Reminders</button>`;
}

function alertsSection(snapshot: Snapshot, selectable = false): string {
  const items = snapshot.today.reminders.filter((item) => item.kind === "alert");
  if (items.length === 0) return "";
  if (selectable) {
    const selected = state.selection.todayCard === "alerts" ? "selected" : "";
    return `<div class="card today-pick ${selected}" data-action="today-card" data-card="alerts"><div class="kicker">Alerts</div><div class="body">${escapeHtml(items[0]?.title ?? "")}</div><div class="sub">${items.length} alert${items.length === 1 ? "" : "s"}</div></div>`;
  }
  return `<div class="hdr"><span>Alerts</span></div><div class="group">${reminderRows(items)}</div>`;
}

function courseraSection(snapshot: Snapshot, selectable = false): string {
  const course = snapshot.today.coursera;
  if (!course) return "";
  if (selectable) {
    const selected = state.selection.todayCard === "coursera" ? "selected" : "";
    return `<div class="card today-pick ${selected}" data-action="today-card" data-card="coursera"><div class="kicker">Coursera</div><div class="title3">${escapeHtml(course.course)}</div>${course.module ? `<div class="sub">${escapeHtml(course.module)}</div>` : ""}</div>`;
  }
  const challenges = course.challenges
    .map((item) => {
      const overdue = challengeIsOverdue(item, snapshot.today.date);
      const formatted = formatChallenge(item, snapshot.today.date);
      const status = formatted.startsWith(`${item.title} · `) ? formatted.slice(item.title.length + 3) : formatted;
      return `<div class="li"><div class="grow"><div class="n">${escapeHtml(item.title)}</div><div class="s${overdue ? " overdue" : ""}">${escapeHtml(status)}</div></div></div>`;
    })
    .join("");
  return `<div class="hdr"><span>Coursera</span></div><div class="card">
    <div class="title3">${escapeHtml(course.course)}</div>
    ${course.percent !== undefined ? `<div class="sub">${escapeHtml(String(course.percent))}% complete</div>` : ""}
    ${course.module ? `<div class="body">${escapeHtml(course.module)}</div>` : ""}
    ${course.nextLesson ? `<div class="sub">Next: ${escapeHtml(course.nextLesson)}</div>` : ""}
    ${course.note ? `<div class="small">${escapeHtml(course.note)}</div>` : ""}
  </div>${challenges ? `<div class="group">${challenges}</div>` : ""}`;
}

function todayHeader(snapshot: Snapshot): string {
  const dateLine = `${formatLongDate(snapshot.today.date)} · ${snapshot.today.dayType}`;
  return `${staleBanner(snapshot)}
    <div class="large"><div class="date">${escapeHtml(dateLine)}</div><h1>Today</h1><div class="meta">${updatedMeta(snapshot, snapshot.today.note)}</div></div>`;
}

function todayCards(snapshot: Snapshot): TodayCard[] {
  const cards: TodayCard[] = [];
  if (effectiveWeather(snapshot)) cards.push("weather");
  cards.push("budget");
  if (snapshot.today.glance) cards.push("glance");
  if (snapshot.today.reminders.some((item) => item.kind !== "alert")) cards.push("reminders");
  if (snapshot.today.coursera) cards.push("coursera");
  if (snapshot.today.reminders.some((item) => item.kind === "alert")) cards.push("alerts");
  return cards;
}

function selectedTodayCard(snapshot: Snapshot): TodayCard {
  const cards = todayCards(snapshot);
  if (cards.includes(state.selection.todayCard)) return state.selection.todayCard;
  return cards[0] ?? "weather";
}

function todayLeft(snapshot: Snapshot): string {
  return `${todayHeader(snapshot)}${weatherCard(snapshot, "select")}${budgetCard(snapshot, "select")}${glanceCard(snapshot, "select")}${remindersSection(snapshot, "select")}${courseraSection(snapshot, true)}${alertsSection(snapshot, true)}${nextUpRow(snapshot)}${todayCalendar(snapshot)}`;
}

function weatherDailyFacts(snapshot: Snapshot): string {
  const weather = effectiveWeather(snapshot);
  if (!weather) return "";
  const rows = [
    weather.high ? `<div class="li"><div class="t">High</div><div class="grow"><div class="n">${escapeHtml(weather.high)}</div></div></div>` : "",
    weather.low ? `<div class="li"><div class="t">Low</div><div class="grow"><div class="n">${escapeHtml(weather.low)}</div></div></div>` : "",
    weather.summary ? `<div class="li"><div class="t">Conditions</div><div class="grow"><div class="n">${escapeHtml(weather.summary)}</div></div></div>` : "",
  ].filter(Boolean);
  return rows.join("");
}

function todayWeatherDetail(snapshot: Snapshot): string {
  const weather = effectiveWeather(snapshot);
  if (!weather) return `<div class="empty-card"><p>Weather is not available right now. Next refresh: ${escapeHtml(nextRefreshLabel())}.</p></div>`;
  const hours = (weather.hourly ?? [])
    .map((hour) => `<div class="li"><div class="t">${escapeHtml(hour.time)}</div><div class="grow"><div class="n">${escapeHtml(hour.temp)}</div>${hour.summary ? `<div class="s">${escapeHtml(hour.summary)}</div>` : ""}</div></div>`)
    .join("");
  const daily = weatherDailyFacts(snapshot);
  return `<div class="hdr"><span>Weather Detail</span><span>Daily</span></div>
    <div class="card weather-card"><div class="weather-icon" aria-hidden="true">${escapeHtml(weatherIcon())}</div><div class="grow">
      <div class="kicker">Weather</div>
      ${currentWeatherLine()}<div class="title2">${escapeHtml(weatherLine(snapshot))}</div>
      ${weather.summary ? `<div class="body">${escapeHtml(weather.summary)}</div>` : ""}${weatherUpdated()}
    </div></div>
    ${hours ? `<div class="hdr"><span>Hourly</span></div><div class="group">${hours}</div>` : daily ? `<div class="hdr"><span>Daily</span></div><div class="group">${daily}</div>` : ""}`;
}

function todayBudgetDetail(snapshot: Snapshot): string {
  const money = snapshot.money;
  const facts = budgetPaceFacts(snapshot);
  const status = budgetStatusText(facts.spent, money.target, money.cap);
  const allowance = facts.remainingTarget > 0 ? formatMoneyExact(facts.dailyAllowance) : formatMoneyExact(0);
  return `<div class="hdr"><span>Budget Detail</span><span>${escapeHtml(monthWord(facts.currentMonth))}</span></div>
    <div class="card">
      <div class="body">${escapeHtml(status)}</div>
      <div class="sub">Daily allowance left: ${escapeHtml(allowance)} · ${escapeHtml(String(facts.daysLeft))} days left</div>
    </div>
    ${budgetDonutHtml(money.lines)}
    <div class="hdr"><span>Spending By Category</span></div>
    <div class="group">${budgetBars(snapshot)}</div>
    <button class="btn" type="button" data-action="tab" data-tab="money">Open Money</button>`;
}

function todayRight(snapshot: Snapshot): string {
  const card = selectedTodayCard(snapshot);
  switch (card) {
    case "weather":
      return todayWeatherDetail(snapshot);
    case "budget":
      return todayBudgetDetail(snapshot);
    case "glance":
      return `<div class="hdr"><span>Today At A Glance</span></div><div class="card glance-detail-card">${glanceDetailHtml(snapshot)}</div>`;
    case "reminders":
      return remindersSection(snapshot);
    case "coursera":
      return courseraSection(snapshot);
    case "alerts":
      return alertsSection(snapshot);
    default: {
      const exhaustive: never = card;
      return exhaustive;
    }
  }
}

function todayPane(snapshot: Snapshot): string {
  return `${todayHeader(snapshot)}${weatherCard(snapshot, "sheet")}${budgetCard(snapshot, "sheet")}${glanceCard(snapshot, "sheet")}${nextUpRow(snapshot)}${todayCalendar(snapshot)}${remindersSection(snapshot, "sheet")}${courseraSection(snapshot)}${alertsSection(snapshot)}`;
}

function allExercises(workout: Workout): { exercise: Exercise; rounds: number; group: string }[] {
  const rows: { exercise: Exercise; rounds: number; group: string }[] = [];
  for (const move of workout.warmupBlock?.moves ?? []) rows.push({ exercise: move, rounds: 1, group: workout.warmupBlock?.title ?? "Warm-up" });
  for (const superset of workout.supersets) {
    for (const exercise of superset.exercises) rows.push({ exercise, rounds: superset.rounds, group: superset.title });
  }
  for (const exercise of workout.finishers) rows.push({ exercise, rounds: 3, group: "Finisher" });
  for (const move of workout.cooldownBlock?.moves ?? []) rows.push({ exercise: move, rounds: 1, group: workout.cooldownBlock?.title ?? "Cool-down" });
  return rows;
}

function findExercise(workout: Workout, name: string): { exercise: Exercise; rounds: number; group: string } | null {
  return allExercises(workout).find((item) => item.exercise.name === name) ?? null;
}

function selectedExercise(snapshot: Snapshot): { exercise: Exercise; rounds: number; group: string } | null {
  const items = allExercises(snapshot.today.workout);
  if (items.length === 0) return null;
  const found = state.selection.exercise ? items.find((item) => item.exercise.name === state.selection.exercise) : undefined;
  return found ?? items[0];
}

function pictureHtml(exercise: Exercise, group: string, large = false): string {
  if (exercise.image) {
    return `<div class="pic ${large ? "large" : ""}"><img src="/${escapeHtml(exercise.image.replace(/^\//, ""))}" alt=""></div>`;
  }
  return `<div class="pic glyph ${sectionTone(group)} ${large ? "large" : ""}">${glyphSvg(exercise.name, group)}</div>`;
}

function sectionSetProgress(date: string, moves: Exercise[], rounds: number): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const ex of moves) {
    const checked = readCheckedSets(date, ex.name, rounds);
    total += checked.length;
    done += checked.filter(Boolean).length;
  }
  return { done, total };
}

function exerciseRestSeconds(snapshot: Snapshot, exerciseName: string): number {
  const found = findExercise(snapshot.today.workout, exerciseName);
  if (!found) return 0;
  if (typeof found.exercise.restSeconds === "number" && found.exercise.restSeconds > 0) return found.exercise.restSeconds;
  const ss = snapshot.today.workout.supersets.find((s) => s.title === found.group);
  if (ss && ss.restSec > 0) return ss.restSec;
  return 0;
}

function exerciseRow(snapshot: Snapshot, exercise: Exercise, rounds: number, group: string): string {
  const checked = readCheckedSets(snapshot.today.date, exercise.name, rounds);
  const allDone = checked.length > 0 && checked.every(Boolean);
  const selected = isWide() && selectedExercise(snapshot)?.exercise.name === exercise.name;
  const lines = prescriptionLines(exercise).map((line) => `<div class="m">${escapeHtml(line)}</div>`).join("");
  const restLabel = restChipText(exercise);
  const rest = restLabel ? `<div class="chips tight"><span class="chip">${escapeHtml(restLabel)}</span></div>` : "";
  const alt = exercise.alternatives[0] || exercise.alt ? `<div class="alt">or ${escapeHtml(exercise.alternatives[0] ?? exercise.alt ?? "")}</div>` : "";
  const segBtn = segmentButtonHtml(exercise, exercise.name);
  const sets = checked
    .map(
      (on, index) =>
        `<button type="button" class="${on ? "on" : ""}" data-action="toggle-set" data-exercise="${escapeHtml(exercise.name)}" data-rounds="${rounds}" data-index="${index}" aria-label="Set ${index + 1} of ${rounds}${on ? ", done" : ""}"></button>`,
    )
    .join("");
  return `<div class="ex ${selected ? "selected" : ""} ${allDone ? "done" : ""}" role="button" tabindex="0" data-action="open-exercise" data-exercise="${escapeHtml(exercise.name)}" data-rounds="${rounds}" data-group="${escapeHtml(group)}">${pictureHtml(exercise, group)}<div class="grow"><div class="n">${escapeHtml(exercise.name)}</div>${lines}${rest}${alt}${segBtn}</div><div class="sets">${sets}</div></div>`;
}

function moveGroup(snapshot: Snapshot, title: string, time: string | undefined, moves: Exercise[], rounds: number): string {
  if (moves.length === 0 && !time) return "";
  const rows = moves.map((exercise) => exerciseRow(snapshot, exercise, rounds, title)).join("");
  const prog = moves.length > 0 ? sectionSetProgress(snapshot.today.date, moves, rounds) : null;
  const meta = prog ? `<span class="prog" data-prog-group="${escapeHtml(title)}">Sets done: <b>${prog.done}</b> of ${prog.total}</span>` : `<span>${escapeHtml(time ?? "")}</span>`;
  return `<div class="ghdr"><span>${escapeHtml(title)}${time && prog ? ` · ${escapeHtml(time)}` : ""}</span>${meta}</div>${rows ? `<div class="group">${rows}</div>` : ""}`;
}

function cuesHtml(exercise: Exercise): string {
  if (!exercise.cues) return "";
  return `<div class="cues">
    ${exercise.cues.setup ? `<div class="cue"><b>Setup:</b> ${escapeHtml(exercise.cues.setup)}</div>` : ""}
    ${exercise.cues.move ? `<div class="cue"><b>Move:</b> ${escapeHtml(exercise.cues.move)}</div>` : ""}
    ${exercise.cues.avoid ? `<div class="cue avoid"><b>Avoid:</b> ${escapeHtml(exercise.cues.avoid)}</div>` : ""}
  </div>`;
}

function workoutHeader(snapshot: Snapshot): string {
  const workout = snapshot.today.workout;
  return `${staleBanner(snapshot)}
    <div class="large"><div class="date">${escapeHtml(snapshot.today.dayType)} workout · ${escapeHtml(workout.window)}</div><h1>${escapeHtml(workout.name)}</h1><div class="meta">${updatedMeta(snapshot, workout.sourceNote)}</div></div>`;
}

function workoutList(snapshot: Snapshot): string {
  const workout = snapshot.today.workout;
  const intro = `<div class="card">
    <div class="body">${escapeHtml(workout.focus)}</div>
    ${workout.order ? `<div class="sub">Follow along in order: ${escapeHtml(workout.order)}</div>` : ""}
    ${workout.equipment ? `<div class="sub">Equipment: ${escapeHtml(workout.equipment)}</div>` : ""}
    ${chipsHtml(workout)}
  </div>`;
  const supersets = workout.supersets
    .map((superset) => {
      const rows = superset.exercises.map((exercise) => exerciseRow(snapshot, exercise, superset.rounds, superset.title)).join("");
      const prog = sectionSetProgress(snapshot.today.date, superset.exercises, superset.rounds);
      return `<div class="ghdr"><span>${escapeHtml(superset.title)} · ${escapeHtml(supersetMeta(superset.rounds, superset.restSec))}</span><span class="prog" data-prog-group="${escapeHtml(superset.title)}">Sets done: <b>${prog.done}</b> of ${prog.total}</span></div>
        <div class="group">${rows}</div>`;
    })
    .join("");
  const notes = workout.notes.length
    ? `<div class="hdr"><span>Notes</span></div><div class="card">${workout.notes.map((note) => `<div class="body">${escapeHtml(note)}</div>`).join("")}</div>`
    : "";
  const badDay = workout.badDay ? `<div class="hdr"><span>Bad-Day Minimum</span></div><div class="card"><div class="body">${escapeHtml(workout.badDay)}</div></div>` : "";
  return `${workoutHeader(snapshot)}${intro}
    ${moveGroup(snapshot, workout.warmupBlock?.title ?? "Warm-up", workout.warmupBlock?.time ?? workout.warmup, workout.warmupBlock?.moves ?? [], 1)}
    ${badDay}
    ${supersets}
    ${moveGroup(snapshot, "Finisher", undefined, workout.finishers, 3)}
    ${moveGroup(snapshot, workout.cooldownBlock?.title ?? "Cool-down", workout.cooldownBlock?.time ?? workout.cooldown, workout.cooldownBlock?.moves ?? [], 1)}
    ${notes}<div id="rest-timer-slot">${restTimerHtml(getRestTimer())}</div>`;
}

function workoutDetail(snapshot: Snapshot): string {
  const found = selectedExercise(snapshot);
  if (!found) return `<div class="empty-card"><p>No moves in this workout.</p></div>`;
  const { exercise, rounds, group } = found;
  const checked = readCheckedSets(snapshot.today.date, exercise.name, rounds);
  const chips = prescriptionLines(exercise).map((line) => `<span class="chip">${escapeHtml(line)}</span>`).join("");
  const restLabel = restChipText(exercise);
  const sets = checked
    .map(
      (on, index) =>
        `<button type="button" class="${on ? "on" : ""}" data-action="toggle-set" data-exercise="${escapeHtml(exercise.name)}" data-rounds="${rounds}" data-index="${index}" aria-label="Set ${index + 1} of ${rounds}${on ? ", done" : ""}"></button>`,
    )
    .join("");
  return `<div class="hdr"><span>Selected Move</span><span>${escapeHtml(group)}</span></div>
    <div class="card detail-card">
      <div class="detail-top">${pictureHtml(exercise, group, true)}<div class="grow"><div class="kicker">${escapeHtml(group)}</div><div class="title2">${escapeHtml(exercise.name)}</div></div></div>
      <div class="chips">${chips}${restLabel ? `<span class="chip">${escapeHtml(restLabel)}</span>` : ""}${exercise.tempo ? `<span class="chip">Tempo: ${escapeHtml(exercise.tempo)}</span>` : ""}</div>
      ${cuesHtml(exercise)}
      ${exercise.pictureNote ? `<div class="small">${escapeHtml(exercise.pictureNote)}</div>` : ""}
      ${exercise.alternatives.length ? `<div class="small">or ${escapeHtml(exercise.alternatives.join(" · "))}</div>` : ""}
      <div class="sheet-actions"><div class="sets">${sets}</div></div>
      ${segmentButtonHtml(exercise, exercise.name)}
      ${nextExerciseButton(snapshot, exercise.name)}
      <div id="rest-timer-detail-slot">${restTimerHtml(getRestTimer())}</div>
    </div>`;
}

function nextExerciseButton(snapshot: Snapshot, currentName: string): string {
  const list = allExercises(snapshot.today.workout);
  const idx = list.findIndex((item) => item.exercise.name === currentName);
  if (idx < 0 || idx >= list.length - 1) return "";
  const next = list[idx + 1];
  return `<button type="button" class="next-btn" data-action="next-exercise" data-exercise="${escapeHtml(next.exercise.name)}" data-rounds="${next.rounds}" data-group="${escapeHtml(next.group)}"><div><div class="k">Next Exercise</div><div class="n">${escapeHtml(next.exercise.name)}</div></div><span class="arr" aria-hidden="true">›</span></button>`;
}

function workoutPane(snapshot: Snapshot): string {
  return workoutList(snapshot);
}

function sparkline(snapshot: Snapshot): string {
  const animate = !state.nwAnimated;
  state.nwAnimated = true;
  return netWorthChartHtml(snapshot.money.history, snapshot.today.date, state.nwRange, animate);
}

function moneyHeader(snapshot: Snapshot): string {
  const money = snapshot.money;
  const day = money.dayOfMonth ?? zonedClock().date.slice(-2);
  const days = money.daysInMonth ?? 31;
  const stamp = money.updatedAt ? formatMoneyUpdated(money.updatedAt) : formatUpdatedStamp(snapshot.generatedAt);
  const segs = MONEY_VIEWS.map(
    (view) =>
      `<button type="button" class="${state.moneyView === view.id ? "on" : ""}" data-action="money-view" data-view="${view.id}">${view.label}</button>`,
  ).join("");
  return `${staleBanner(snapshot)}
    <div class="large"><div class="date">${escapeHtml(formatMonthTitle(money.month))} · Day ${escapeHtml(String(day))} of ${escapeHtml(String(days))}</div><h1>Money</h1><div class="meta"><span class="dot ${staleLevel(snapshot.generatedAt) === "fresh" ? "" : staleLevel(snapshot.generatedAt)}"></span>${escapeHtml(stamp)}</div></div>
    <div class="seg" role="tablist" aria-label="Money views">${segs}</div>`;
}

function budgetBars(snapshot: Snapshot): string {
  return snapshot.money.lines
    .map((line) => {
      const pct = line.budget > 0 ? (line.spent / line.budget) * 100 : 0;
      const over = line.spent > line.budget;
      const near = !over && pct > 85;
      const diff = Math.abs(line.budget - line.spent);
      const statusLbl = over ? `Over ${formatMoneyExact(diff)}` : `Left ${formatMoneyExact(diff)}`;
      const toneClass = over ? "over" : near ? "near" : "";
      const limitPct = over && line.spent > 0 ? Math.max(12, Math.min(88, (line.budget / line.spent) * 100)) : 0;
      const barHtml = over
        ? `<div class="bar overbar"><i class="over" style="width:100%"></i><span class="limit" style="left:${limitPct.toFixed(1)}%" title="Budget limit"></span></div>`
        : `<div class="bar"><i class="${toneClass}" style="width:${clampPercent(pct)}%"></i></div>`;
      return `<div class="brow" role="button" tabindex="0" data-action="filter-budget-cat" data-category="${escapeHtml(line.id ?? line.name)}"><div class="top"><span class="nm">${escapeHtml(line.name)}</span><span class="num"><b>${escapeHtml(formatMoneyExact(line.spent))}</b> / ${escapeHtml(formatMoney(line.budget))}</span></div>${barHtml}<div class="left-lbl ${toneClass}"><span>${escapeHtml(statusLbl)}</span><span class="go" aria-hidden="true">›</span></div></div>`;
    })
    .join("");
}

function moneyOverviewCore(snapshot: Snapshot): string {
  const money = snapshot.money;
  const net = money.netWorth
    ? `<div class="card"><div class="kicker">Net Worth · Assets Minus Liabilities</div>
        <div class="nw"><div class="big">${escapeHtml(formatAccountBalance(money.netWorth.value))}</div></div>
        ${money.netWorth.delta !== undefined ? `<div class="delta ${money.netWorth.delta < 0 ? "down" : ""}">${money.netWorth.delta >= 0 ? "▲" : "▼"} ${escapeHtml(formatAccountBalance(Math.abs(money.netWorth.delta)))}${money.netWorth.since ? ` since ${escapeHtml(formatReadableDate(money.netWorth.since))}` : ""}</div>` : ""}
        ${money.netWorth.trendNote ? `<div class="small">${escapeHtml(money.netWorth.trendNote)}</div>` : ""}
        ${sparkline(snapshot)}
        <div class="tiles">
          ${money.assets !== undefined ? `<div class="tile"><div class="l">Assets</div><div class="v">${escapeHtml(formatAccountBalance(money.assets))}</div><div class="d">Cash + Investments</div></div>` : ""}
          ${money.liabilities !== undefined ? `<div class="tile"><div class="l">Liabilities</div><div class="v">${escapeHtml(formatAccountBalance(money.liabilities))}</div><div class="d">Loans + Cards</div></div>` : ""}
        </div></div>`
    : "";
  return `${net}
    <div class="hdr"><span>Budget Pace</span></div>
    ${budgetCard(snapshot)}
    <div class="hdr"><span>Spending Vs Budget</span></div><div class="group">${budgetBars(snapshot)}</div>`;
}

function moneyOverview(snapshot: Snapshot): string {
  return `${moneyOverviewCore(snapshot)}${moneyAnalysis(snapshot)}`;
}

function moneyAnalysis(snapshot: Snapshot): string {
  const insights = moneyInsights(snapshot);
  if (insights.length === 0) return `<div class="empty-card"><p>Not enough recent data for an analysis yet.</p></div>`;
  const rows = insights
    .map((insight) => `<div class="insight plain"><div class="body">${escapeHtml(insight.text)}</div></div>`)
    .join("");
  return `<div class="hdr"><span>Brief Analysis</span><span>Generated from your data</span></div>
    <div class="card analysis">${rows}</div>
    <div class="small">Based on data from ${escapeHtml(formatUpdatedStamp(snapshot.generatedAt).replace(/^Updated /, ""))}. Not advice.</div>`;
}

interface BudgetSheetRow {
  tx: Snapshot["money"]["transactions"][number];
  amount: number;
  split: boolean;
}

function budgetLineFor(snapshot: Snapshot, id: string) {
  return snapshot.money.lines.find((line) => (line.id ?? line.name) === id || line.name === id) ?? null;
}

/** Every transaction in the budget month that counts toward this budget row, with split amounts applied. */
export function budgetCategoryRows(snapshot: Snapshot, id: string): BudgetSheetRow[] {
  const line = budgetLineFor(snapshot, id);
  const key = line ? (line.id ?? line.name) : id;
  const names = new Set([key, line?.name ?? id, id]);
  const month = snapshot.money.month;
  const rows: BudgetSheetRow[] = [];
  for (const tx of snapshot.money.transactions) {
    if (!tx.date.startsWith(month)) continue;
    if (tx.budgetAllocations && tx.budgetAllocations.length > 0) {
      const part = tx.budgetAllocations.filter((a) => names.has(a.budgetCategoryId)).reduce((sum, a) => sum + a.amount, 0);
      if (tx.budgetAllocations.some((a) => names.has(a.budgetCategoryId))) {
        rows.push({ tx, amount: -Math.round(part * 100) / 100, split: true });
      }
      continue;
    }
    if (tx.budgetCategoryId && names.has(tx.budgetCategoryId)) {
      rows.push({ tx, amount: tx.amount, split: false });
      continue;
    }
    if (!tx.budgetCategoryId && tx.amount < 0 && names.has(tx.category)) rows.push({ tx, amount: tx.amount, split: false });
  }
  return rows.sort((a, b) => b.tx.date.localeCompare(a.tx.date));
}

function signedMoney(amount: number): string {
  return amount < 0 ? "-" + formatMoneyExact(Math.abs(amount)) : "+" + formatMoneyExact(amount);
}

function renderBudgetCategoryResults(snapshot: Snapshot, id: string): string {
  const sheet = state.sheet?.kind === "budget" && state.sheet.id === id ? state.sheet : null;
  const query = (sheet ? sheet.query : state.txQuery).trim().toLowerCase();
  const pendingOnly = sheet ? sheet.pendingOnly : state.txPendingOnly;
  const line = budgetLineFor(snapshot, id);
  const all = budgetCategoryRows(snapshot, id);
  const rows = all.filter(({ tx }) => {
    if (pendingOnly && !tx.pending) return false;
    if (!query) return true;
    return [tx.merchant, tx.category, tx.accountLast4 ?? ""].join(" ").toLowerCase().includes(query);
  });
  const total = Math.round(all.reduce((sum, r) => sum + -r.amount, 0) * 100) / 100;
  const label = line?.name ?? id;
  const monthLabel = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" })
    .format(new Date(snapshot.money.month + "-15T12:00:00Z"));
  const summary = '<div class="filter-note budget-sheet-total" data-budget-total="' + total.toFixed(2) + '"><b>' + escapeHtml(label) + "</b> · " + escapeHtml(monthLabel) + " · " + all.length + " transaction" + (all.length === 1 ? "" : "s") + " · Total: <b>" + escapeHtml(formatMoneyExact(total)) + "</b>" + (line ? " of " + escapeHtml(formatMoneyExact(line.spent)) + " spent" : "") + "</div>";
  const groups = new Map<string, BudgetSheetRow[]>();
  for (const row of rows) {
    const list = groups.get(row.tx.date) ?? [];
    list.push(row);
    groups.set(row.tx.date, list);
  }
  const body = [...groups.entries()]
    .map(([date, list]) => {
      const dayTotal = list.reduce((sum, r) => sum + r.amount, 0);
      const items = list
        .map(({ tx, amount, split }) => {
          const acct = tx.accountLast4 ? " · ••" + tx.accountLast4 : "";
          const pending = tx.pending ? " · Pending" : "";
          const splitNote = split ? " · Split, " + formatMoneyExact(Math.abs(tx.amount)) + " total" : "";
          const cls = amount > 0 ? "pos" : "";
          return '<div class="li" data-budget-row><div class="grow"><div class="n">' + escapeHtml(tx.merchant) + '</div><div class="s">' + escapeHtml(tx.category + acct + pending + splitNote) + '</div></div><div class="val ' + cls + '">' + escapeHtml(signedMoney(amount)) + "</div></div>";
        })
        .join("");
      return '<div class="hdr dayhdr"><span>' + escapeHtml(formatReadableDate(date, true)) + '</span><span class="sub-total">' + escapeHtml(signedMoney(dayTotal)) + '</span></div><div class="group">' + items + "</div>";
    })
    .join("");
  if (!body) {
    return summary + '<div class="empty-card"><p>No matching transactions.</p><button type="button" class="btn gray clear-btn" data-action="clear-tx-search">Clear Search</button></div>';
  }
  return summary + body;
}

function renderTransactionResults(snapshot: Snapshot): string {
  if (state.txBudgetCategory) return renderBudgetCategoryResults(snapshot, state.txBudgetCategory);
  const query = state.txQuery.trim().toLowerCase();
  const loaded = recentTransactions(snapshot.money.transactions);
  const items = loaded.filter((item) => {
    if (state.txPendingOnly && !item.pending) return false;
    if (state.txCategory && item.category.toLowerCase() !== state.txCategory.toLowerCase()) return false;
    if (!query) return true;
    return [item.merchant, item.category, item.accountLast4 ?? ""].join(" ").toLowerCase().includes(query);
  });
  const groups = new Map<string, typeof items>();
  for (const item of items) {
    const list = groups.get(item.date) ?? [];
    list.push(item);
    groups.set(item.date, list);
  }
  const hasFilter = Boolean(query || state.txCategory || state.txPendingOnly);
  const note = hasFilter
    ? '<div class="filter-note">Showing ' + items.length + " of " + loaded.length + " recent transactions</div>"
    : "";
  const body = [...groups.entries()]
    .map(([date, list]) => {
      const dayTotal = list.reduce((sum, tx) => sum + tx.amount, 0);
      const dayTotalText = dayTotal < 0 ? "-" + formatMoneyExact(Math.abs(dayTotal)) : "+" + formatMoneyExact(dayTotal);
      const rows = list
        .map((item) => {
          const acct = item.accountLast4 ? " · ••" + item.accountLast4 : "";
          const pending = item.pending ? " · Pending" : "";
          const cls = item.amount > 0 ? "pos" : "";
          const amt = item.amount > 0 ? "+" + formatMoneyExact(item.amount) : "-" + formatMoneyExact(Math.abs(item.amount));
          return '<div class="li"><div class="grow"><div class="n">' + escapeHtml(item.merchant) + '</div><div class="s">' + escapeHtml(item.category + acct + pending) + '</div></div><div class="val ' + cls + '">' + escapeHtml(amt) + "</div></div>";
        })
        .join("");
      return '<div class="hdr dayhdr"><span>' + escapeHtml(formatReadableDate(date, true)) + '</span><span class="sub-total">' + escapeHtml(dayTotalText) + '</span></div><div class="group">' + rows + "</div>";
    })
    .join("");
  if (!body) {
    return '<div class="empty-card"><p>' + (hasFilter ? "No matching transactions." : "No recent transactions yet.") + "</p>" + (hasFilter ? '<button type="button" class="btn gray clear-btn" data-action="clear-tx-search">Clear Search</button>' : "") + "</div>";
  }
  return note + body;
}

function moneyTransactions(snapshot: Snapshot): string {
  const loaded = recentTransactions(snapshot.money.transactions);
  const catSet = new Set(loaded.map((t) => t.category).filter(Boolean));
  if (state.txCategory) catSet.add(state.txCategory);
  const budgetChip = state.txBudgetCategory
    ? '<button type="button" class="fchip on" data-action="tx-filter-all" aria-pressed="true">Budget: ' + escapeHtml(budgetLineFor(snapshot, state.txBudgetCategory)?.name ?? state.txBudgetCategory) + "</button>"
    : "";
  const categories = [...catSet].sort((a, b) => a.localeCompare(b));
  const pendingCount = loaded.filter((t) => t.pending).length;
  const chips = [
    `<button type="button" class="fchip ${!state.txCategory && !state.txPendingOnly && !state.txBudgetCategory ? "on" : ""}" data-action="tx-filter-all" aria-pressed="${!state.txCategory && !state.txPendingOnly && !state.txBudgetCategory}">All</button>`,
    budgetChip,
    pendingCount > 0
      ? `<button type="button" class="fchip ${state.txPendingOnly ? "on" : ""}" data-action="tx-filter-pending" aria-pressed="${state.txPendingOnly}"><span class="dotp" aria-hidden="true"></span>Pending (${pendingCount})</button>`
      : "",
    ...categories.map(
      (cat) =>
        `<button type="button" class="fchip ${state.txCategory?.toLowerCase() === cat.toLowerCase() ? "on" : ""}" data-action="tx-filter-cat" data-category="${escapeHtml(cat)}" aria-pressed="${state.txCategory?.toLowerCase() === cat.toLowerCase()}">${escapeHtml(cat)}</button>`,
    ),
  ]
    .filter(Boolean)
    .join("");
  return `<label class="sr-only" for="tx-search">Search transactions</label>
    <input id="tx-search" class="search" type="search" placeholder="Search merchant, category, or card" aria-label="Search transactions" value="${escapeHtml(state.txQuery)}" data-action="tx-search">
    <div class="chips-row" role="group" aria-label="Filter transactions" data-hscroll>${chips}</div>
    <div id="tx-results">${renderTransactionResults(snapshot)}</div>`;
}

function upcomingRow(item: UpcomingItem, today: string): string {
  const status = billDueStatus(item.due, today);
  const pill =
    status === "today"
      ? '<span class="due-pill today">Today</span>'
      : status === "tomorrow"
        ? '<span class="due-pill tomorrow">Tomorrow</span>'
        : status === "overdue"
          ? '<span class="due-pill overdue">Overdue</span>'
          : "";
  const dueText = item.due ? `Due ${formatReadableDate(item.due)}` : item.cadence ? item.cadence : "Recurring";
  const est = item.estimated ? " · estimated" : item.approx ? " · approx." : "";
  const sClass = status === "overdue" ? "s overdue-txt" : "s";
  return `<div class="li"><div class="grow"><div class="n">${pill}${escapeHtml(item.name)}</div><div class="${sClass}">${escapeHtml(dueText)}${escapeHtml(est)}</div></div><div class="val">${escapeHtml(formatMoneyExact(item.amount))}</div></div>`;
}

function moneyUpcoming(snapshot: Snapshot): string {
  const today = snapshot.today.date;
  const groups = groupUpcoming(snapshot.money, today);
  const section = (title: string, items: UpcomingItem[]): string =>
    items.length > 0 ? `<div class="hdr"><span>${title}</span></div><div class="group">${items.map((item) => upcomingRow(item, today)).join("")}</div>` : "";
  const summary = `<div class="card"><div class="kicker">Recurring Bills</div><div class="title2">${escapeHtml(formatMoneyExact(groups.monthlyTotal))} / month</div><div class="sub">Monthly recurring items and scheduled yearly charges</div></div>`;
  const sections = `${section("Next 7 Days", groups.next7)}${section("This Month", groups.thisMonth)}${section("Later", groups.later)}`;
  return `${summary}${sections || '<div class="empty-card"><p>No upcoming bills scheduled.</p></div>'}`;
}

function moneyAccounts(snapshot: Snapshot): string {
  const groups = new Map<string, Snapshot["money"]["accounts"]>();
  for (const account of snapshot.money.accounts) {
    const key = account.group ?? "accounts";
    const list = groups.get(key) ?? [];
    list.push(account);
    groups.set(key, list);
  }
  const sections = [...groups.entries()]
    .map(([group, accounts]) => {
      const rows = accounts
        .map((account) => {
          const title = accountTitle(account.label, account.last4, account.asOf);
          const name = `${escapeHtml(account.label)}${account.last4 ? ` ··${escapeHtml(account.last4)}` : ""}${account.asOf ? ` <small>· ${escapeHtml(account.asOf)}</small>` : ""}`;
          return `<div class="ac"><span class="nm" title="${escapeHtml(title)}">${name}</span><span class="v">${escapeHtml(formatAccountBalance(account.balance))}</span></div>`;
        })
        .join("");
      return `<div class="hdr"><span>${escapeHtml(group)}</span></div><div class="group">${rows}</div>`;
    })
    .join("");
  const holdings = snapshot.money.holdings
    .map((holding) => `<div class="ac"><span class="nm">${escapeHtml(holding.name)}</span><span class="v">${escapeHtml(formatAccountBalance(holding.value))}</span></div>`)
    .join("");
  const tsp = snapshot.money.tsp
    ? `<div class="hdr"><span>Retirement</span><span>As of ${escapeHtml(snapshot.money.tsp.asOf)}</span></div><div class="group"><div class="ac"><span class="nm">${escapeHtml(tspDisplayName(snapshot.money.tsp))}</span><span class="v">${escapeHtml(formatAccountBalance(snapshot.money.tsp.balance))}</span></div></div>`
    : "";
  return `${sections}${holdings ? `<div class="hdr"><span>Holdings</span></div><div class="group">${holdings}</div>` : ""}${tsp}`;
}

function moneyRight(snapshot: Snapshot): string {
  switch (state.moneyView) {
    case "overview":
      return moneyAnalysis(snapshot);
    case "transactions":
      return moneyTransactions(snapshot);
    case "upcoming":
      return moneyUpcoming(snapshot);
    case "accounts":
      return moneyAccounts(snapshot);
    default: {
      const exhaustive: never = state.moneyView;
      return exhaustive;
    }
  }
}

function moneyPane(snapshot: Snapshot): string {
  const header = moneyHeader(snapshot);
  switch (state.moneyView) {
    case "overview":
      return `${header}${moneyOverview(snapshot)}`;
    case "transactions":
      return `${header}${moneyTransactions(snapshot)}`;
    case "upcoming":
      return `${header}${moneyUpcoming(snapshot)}`;
    case "accounts":
      return `${header}${moneyAccounts(snapshot)}`;
    default: {
      const exhaustive: never = state.moneyView;
      return exhaustive;
    }
  }
}

function scheduleDays(snapshot: Snapshot) {
  return snapshot.schedule.days.filter((day) => day.date >= snapshot.today.date).slice(0, 7);
}

function selectedSchedule(snapshot: Snapshot): { date: string; block: ClassifiedBlock } | null {
  const clock = zonedClock();
  const days = scheduleDays(snapshot);
  const date = state.selection.scheduleDate && days.some((day) => day.date === state.selection.scheduleDate) ? state.selection.scheduleDate : snapshot.today.date;
  const day = days.find((item) => item.date === date) ?? days[0];
  if (!day) return null;
  const blocks = classifyDayBlocks(day.blocks, day.date, clock);
  const match = blocks.find((block) => block.start === state.selection.scheduleStart && block.label === state.selection.scheduleLabel);
  const fallback = blocks.find((block) => block.phase === "current" || block.phase === "next") ?? blocks[0];
  const block = match ?? fallback;
  return block ? { date: day.date, block } : null;
}

function renderDetailSections(sections: ScheduleDetailSections, rowKey: string, compact: boolean): string {
  const parts: string[] = [];
  if (sections.goal) {
    parts.push(`<div class="goal"><b>Goal:</b> ${escapeHtml(sections.goal)}</div>`);
  }
  const steps = sections.steps ?? [];
  if (steps.length > 0) {
    const showAll = !compact || steps.length <= 3 || state.expandedStepsFull[rowKey] === true;
    const visibleSteps = showAll ? steps : steps.slice(0, 3);
    const items = visibleSteps
      .map((step) => {
        const dur = typeof step.minutes === "number" ? `<span class="dur">${escapeHtml(String(step.minutes))} min</span>` : "";
        return `<div class="step ${step.done ? "done" : ""}"><span class="box" aria-hidden="true"></span><span class="txt">${escapeHtml(step.text)}</span>${dur}</div>`;
      })
      .join("");
    const toggle = !showAll
      ? `<button type="button" class="show-more-btn" data-action="show-all-steps" data-row-key="${escapeHtml(rowKey)}">Show All ${steps.length} Steps</button>`
      : "";
    parts.push(`<div class="steps">${items}${toggle}</div>`);
  }
  const ifAble = sections.ifAble ?? [];
  if (ifAble.length > 0) {
    const extras = ifAble
      .map((item) => {
        const dur = typeof item.minutes === "number" ? `<span class="dur">${escapeHtml(String(item.minutes))} min</span>` : "";
        return `<div class="step"><span class="box" aria-hidden="true"></span><span class="txt">${escapeHtml(item.text)}</span>${dur}</div>`;
      })
      .join("");
    parts.push(`<div class="ifable"><div class="lbl">If Able</div><div class="steps">${extras}</div></div>`);
  }
  if (sections.note) {
    parts.push(`<div class="note-line">${escapeHtml(sections.note)}</div>`);
  }
  return `<div class="sched-detail">${parts.join("")}</div>`;
}

function scheduleRow(block: ClassifiedBlock, date: string, checkable: boolean, selectable: boolean): string {
  const checked = checkable && isScheduleChecked(date, block.start, block.label);
  const done = block.phase === "done" || checked;
  const selected = selectable && state.selection.scheduleDate === date && state.selection.scheduleStart === block.start && state.selection.scheduleLabel === block.label;
  const badge =
    !done && block.phase === "next"
      ? '<span class="badge">NEXT</span>'
      : !done && block.phase === "current"
        ? '<span class="badge">NOW</span>'
        : "";
  const phaseClass = done ? "done" : block.phase === "upcoming" ? "" : block.phase;
  const title = scheduleShortTitle(block);
  const longDetail = scheduleLongDetail(block);
  const hasDetail = Boolean(block.detailSections || longDetail);
  const rowKey = `${date}:${block.start}:${block.label}`;
  const expanded = !selectable && state.expandedSchedule === rowKey;
  let detail = "";
  if (expanded && hasDetail) {
    detail = block.detailSections
      ? renderDetailSections(block.detailSections, rowKey, true)
      : `<div class="s">${escapeHtml(longDetail ?? "")}</div>`;
  }
  const check = checkable
    ? `<button class="chk-hit" type="button" data-action="toggle-check" data-date="${escapeHtml(date)}" data-start="${escapeHtml(block.start)}" data-label="${escapeHtml(block.label)}" aria-label="Check off ${escapeHtml(title)}"><span class="chk ${checked || done ? "on" : ""}"></span></button>`
    : "";
  const chevron = !selectable && hasDetail ? '<span class="chev" aria-hidden="true">›</span>' : "";
  const attrs = selectable
    ? ` role="button" tabindex="0" aria-selected="${selected}" data-action="select-block" data-date="${escapeHtml(date)}" data-start="${escapeHtml(block.start)}" data-label="${escapeHtml(block.label)}"`
    : hasDetail
      ? ` role="button" tabindex="0" aria-expanded="${expanded}" data-action="expand-block" data-date="${escapeHtml(date)}" data-start="${escapeHtml(block.start)}" data-label="${escapeHtml(block.label)}"`
      : "";
  return `<div class="li ${phaseClass} ${selected ? "selected" : ""} ${expanded ? "open" : ""}"${attrs} data-check-row="${escapeHtml(rowKey)}" data-phase="${block.phase}"><div class="t">${escapeHtml(block.timeLabel)}</div><div class="grow"><div class="n">${escapeHtml(title)}${badge}</div>${detail}</div>${chevron}${check}</div>`;
}

function scheduleHeader(snapshot: Snapshot): string {
  return `${staleBanner(snapshot)}
    <div class="large"><div class="date">Today and the next 6 days</div><h1>Schedule</h1><div class="meta">${updatedMeta(snapshot)}</div></div>
    <button type="button" class="jump" data-action="jump-now">Jump To Now</button>`;
}

function dayChips(snapshot: Snapshot, selectedDate: string): string {
  return `<div class="daychips" data-hscroll>${scheduleDays(snapshot)
    .map((day) => {
      const label = formatLongDate(day.date);
      const dayNum = day.date.slice(-2).replace(/^0/, "");
      const weekday = label.split(",")[0]?.slice(0, 3) ?? "";
      return `<button type="button" class="daychip ${day.date === selectedDate ? "on" : ""}" data-action="select-day" data-date="${escapeHtml(day.date)}"><b>${escapeHtml(dayNum)}</b><span>${escapeHtml(weekday)}</span></button>`;
    })
    .join("")}</div>`;
}

function scheduleList(snapshot: Snapshot, selectedDate: string, selectable: boolean): string {
  const clock = zonedClock();
  const day = scheduleDays(snapshot).find((item) => item.date === selectedDate) ?? scheduleDays(snapshot)[0];
  if (!day) return '<div class="empty-card"><p>No schedule days available right now.</p></div>';
  const blocks = classifyDayBlocks(day.blocks, day.date, clock);
  return `<div class="hdr"><span>${escapeHtml(formatLongDate(day.date))}</span><span>${escapeHtml(day.date === snapshot.today.date ? snapshot.today.dayType : "")}</span></div>
    ${calendarCard(snapshot, [day.date])}<div class="group">${blocks.map((block) => scheduleRow(block, day.date, day.date === snapshot.today.date, selectable)).join("")}</div>`;
}

function scheduleDetail(snapshot: Snapshot): string {
  const selected = selectedSchedule(snapshot);
  if (!selected) return `<div class="empty-card"><p>No block selected.</p></div>`;
  const { date, block } = selected;
  const done = block.phase === "done" || isScheduleChecked(date, block.start, block.label);
  const rowKey = `${date}:${block.start}:${block.label}`;
  const showKind = Boolean(block.kind && block.kind.toLowerCase() !== "other");
  const detailHtml = block.detailSections
    ? renderDetailSections(block.detailSections, rowKey, false)
    : scheduleLongDetail(block)
      ? `<div class="body">${escapeHtml(scheduleLongDetail(block) ?? "")}</div>`
      : "";
  return `<div class="hdr"><span>Selected Block</span>${showKind ? `<span>${escapeHtml((block.kind ?? "").toUpperCase())}</span>` : ""}</div>
    <div class="card">
      <div class="kicker">${escapeHtml(formatLongDate(date))} · ${escapeHtml(block.timeLabel)}${done ? " · Done" : ""}</div>
      <div class="title2">${escapeHtml(scheduleShortTitle(block))}</div>
      ${detailHtml}
      ${showKind ? `<div class="chips"><span class="chip">Kind: ${escapeHtml(block.kind ?? "")}</span></div>` : ""}
    </div>`;
}

function schedulePane(snapshot: Snapshot): string {
  const clock = zonedClock();
  const body = scheduleDays(snapshot)
    .map((day) => {
      const blocks = classifyDayBlocks(day.blocks, day.date, clock);
      return `<div class="dayblock"><h2>${escapeHtml(formatLongDate(day.date))}</h2>${calendarCard(snapshot, [day.date])}<div class="group">${blocks.map((block) => scheduleRow(block, day.date, day.date === snapshot.today.date, false)).join("")}</div></div>`;
    })
    .join("");
  return `${scheduleHeader(snapshot)}${body || '<div class="empty-card"><p>No schedule days available right now.</p></div>'}`;
}

function freshnessRow(label: string, hint: string, value: string | undefined): string {
  return `<div class="li"><div class="grow"><div class="n">${escapeHtml(label)}</div><div class="s">${escapeHtml(hint)}</div></div><div class="val">${escapeHtml(value ? formatUpdatedStamp(value).replace(/^Updated /, "") : "—")}</div></div>`;
}

function settingsHeader(snapshot: Snapshot): string {
  return `${staleBanner(snapshot)}
    <div class="large"><div class="date">Duo Hub</div><h1>Settings</h1><div class="meta">${updatedMeta(snapshot)}</div></div>`;
}

function settingsCategoryHint(id: SettingsCategory): string {
  switch (id) {
    case "appearance":
      return "Light, Dark, or System";
    case "haptics":
      return "On check-off and tab swipe";
    case "text":
      return state.settings.textSize === "default" ? "Default" : state.settings.textSize === "large" ? "Large" : "Extra Large";
    case "tab":
      return state.settings.defaultTab === "automatic" ? "Automatic" : TABS.find((tab) => tab.id === state.settings.defaultTab)?.label ?? "Today";
    case "freshness":
      return "Per source";
    case "grok":
      return "grok.com";
    case "signout":
      return "";
    default: {
      const exhaustive: never = id;
      return exhaustive;
    }
  }
}

function settingsList(selected: SettingsCategory | null): string {
  return `<div class="group">${SETTINGS_CATEGORIES.map((item) => {
    const on = selected === item.id ? "selected" : "";
    const danger = item.id === "signout" ? "danger" : "";
    const row = `<button class="li ${on} ${danger}" type="button" data-action="settings-cat" data-cat="${item.id}"><div class="grow"><div class="n">${escapeHtml(item.label)}</div>${settingsCategoryHint(item.id) ? `<div class="s">${escapeHtml(settingsCategoryHint(item.id))}</div>` : ""}</div><span class="chev">›</span></button>`;
    return item.id === "haptics" ? row + `<div class="li"><div class="grow"><div class="n">Timer Sound</div><div class="s">Chime when a workout timer finishes, even when your iPhone is on silent. It may briefly pause other music.</div></div><button class="toggle ${state.settings.timerSound ? "on" : ""}" type="button" role="switch" data-action="timer-sound" aria-checked="${state.settings.timerSound}" aria-label="Timer Sound"></button></div>` : row;
  }).join("")}</div>`;
}

function settingsDetail(snapshot: Snapshot, category: SettingsCategory): string {
  const themeButtons = (["system", "light", "dark"] as ThemePreference[])
    .map(
      (value) =>
        `<button type="button" class="${state.settings.theme === value ? "on" : ""}" data-action="theme" data-theme="${value}">${value === "system" ? "System" : value === "light" ? "Light" : "Dark"}</button>`,
    )
    .join("");
  switch (category) {
    case "appearance":
      return `<div class="hdr"><span>Appearance</span><span>Live Preview</span></div>
        <div class="seg" role="group" aria-label="Appearance">${themeButtons}</div>
        <div class="small">System follows the iPhone appearance. The preview updates as soon as you pick one.</div>
        <div class="hdr"><span>Contrast</span></div>
        <div class="group"><div class="li"><div class="grow"><div class="n">Increase Contrast</div><div class="s">Stronger borders and darker text on glass</div></div><button class="toggle ${state.settings.highContrast ? "on" : ""}" type="button" data-action="high-contrast" aria-pressed="${state.settings.highContrast}" aria-label="Increase Contrast"></button></div></div>
        <div class="preview-pair">
          <div class="preview light-preview"><b>Light</b><span>White background · gray cards</span></div>
          <div class="preview dark-preview"><b>Dark</b><span>True black · dark cards</span></div>
        </div>`;
    case "haptics":
      return `<div class="hdr"><span>Haptics</span></div>
        <div class="group"><div class="li"><div class="grow"><div class="n">Haptics</div><div class="s">On check-off and tab swipe</div></div><button class="toggle ${state.settings.haptics ? "on" : ""}" type="button" data-action="haptics" aria-pressed="${state.settings.haptics}"></button></div></div>`;
    case "text":
      return `<div class="hdr"><span>Text Size</span></div>
        <div class="group">
          ${(["default", "large", "xlarge"] as const)
            .map((size) => `<button class="li ${state.settings.textSize === size ? "selected" : ""}" type="button" data-action="text-size" data-size="${size}"><div class="grow"><div class="n">${size === "default" ? "Default" : size === "large" ? "Large" : "Extra Large"}</div></div></button>`)
            .join("")}
        </div>
        <div class="card"><div class="body">Sample sentence: the hub keeps labels readable at this size.</div></div>`;
    case "tab":
      return `<div class="hdr"><span>Default Tab</span></div>
        <div class="group">
          ${(["automatic", "today", "workouts", "schedule", "money", "settings"] as const)
            .map((tab) => `<button class="li ${state.settings.defaultTab === tab ? "selected" : ""}" type="button" data-action="default-tab" data-tab="${tab}"><div class="grow"><div class="n">${tab === "automatic" ? "Automatic" : TABS.find((item) => item.id === tab)?.label ?? tab}</div>${tab === "automatic" ? `<div class="s">Automatic opens Today.</div>` : ""}</div></button>`)
            .join("")}
        </div>`;
    case "freshness": {
      const freshness = snapshot.freshness;
      return `<div class="hdr"><span>Data Freshness</span></div>
        <div class="group">
          ${freshnessRow("Workout", "Morning Rundown", freshness?.workout)}
          ${freshnessRow("Schedule", "Day Schedule", freshness?.schedule)}
          ${freshnessRow("Money", "Finance Refresh", freshness?.money ?? snapshot.money.updatedAt)}
          ${freshnessRow("TSP", "Monthly", freshness?.tsp)}
        </div>`;
    }
    case "grok":
      return `<div class="hdr"><span>Open Grok</span></div>
        <div class="grok"><a class="btn" href="https://grok.com/" target="_blank" rel="noopener noreferrer">Open Grok</a><div class="small">Opens the Grok app if installed, otherwise grok.com</div></div>`;
    case "signout":
      return `<div class="hdr"><span>Sign Out</span></div>
        <div class="group"><a class="li" href="/cdn-cgi/access/logout"><div class="grow"><div class="n">Sign Out</div></div></a></div>`;
    default: {
      const exhaustive: never = category;
      return exhaustive;
    }
  }
}

function settingsPane(snapshot: Snapshot): string {
  if (state.settingsDetail) {
    return `${settingsHeader(snapshot)}<button class="text-btn" data-action="settings-back" type="button">‹ Settings</button>${settingsDetail(snapshot, state.selection.settingsCategory)}`;
  }
  return `${settingsHeader(snapshot)}${settingsList(null)}`;
}

function navButtons(on: TabId): string {
  return TABS.map(
    (tab) =>
      `<button class="tab ${tab.id === on ? "on" : ""}" data-action="tab" data-tab="${tab.id}" type="button">${ICONS[tab.id]}<span>${tab.label}</span></button>`,
  ).join("");
}

function rail(on: TabId): string {
  return `<nav class="rail glass" aria-label="Main">${navButtons(on)}</nav>`;
}

function tabbar(on: TabId): string {
  return `<nav class="tabbar glass" aria-label="Main">${navButtons(on)}</nav>`;
}

function paneContent(snapshot: Snapshot): string {
  switch (state.tab) {
    case "today":
      return todayPane(snapshot);
    case "workouts":
      return workoutPane(snapshot);
    case "schedule":
      return schedulePane(snapshot);
    case "reminders":
      return remindersFoldedPane(snapshot, state.remindersLocal, state.remindersUi);
    case "money":
      return moneyPane(snapshot);
    case "settings":
      return settingsPane(snapshot);
    default: {
      const exhaustive: never = state.tab;
      return exhaustive;
    }
  }
}

function wideScreen(snapshot: Snapshot): string {
  switch (state.tab) {
    case "today":
      return `<div class="screen" data-tab="today" data-today-layout="list-detail"><div class="panes split-today"><div class="pane left" data-scroll="left">${todayLeft(snapshot)}</div><div class="pane right" data-scroll="right" data-today-detail="${selectedTodayCard(snapshot)}">${todayRight(snapshot)}</div></div></div>`;
    case "workouts":
      return `<div class="screen" data-tab="workouts"><div class="panes split-list"><div class="pane left" data-scroll="left">${workoutList(snapshot)}</div><div class="pane right" data-scroll="right">${workoutDetail(snapshot)}</div></div></div>`;
    case "schedule": {
      const selected = selectedSchedule(snapshot);
      const date = selected?.date ?? snapshot.today.date;
      return `<div class="screen" data-tab="schedule"><div class="panes split-list"><div class="pane left" data-scroll="left">${scheduleHeader(snapshot)}${dayChips(snapshot, date)}${scheduleList(snapshot, date, true)}</div><div class="pane right" data-scroll="right">${scheduleDetail(snapshot)}</div></div></div>`;
    }
    case "reminders":
      return remindersWideScreen(snapshot, state.remindersLocal, state.remindersUi);
    case "money":
      return `<div class="screen money-wide" data-tab="money">${moneyHeader(snapshot)}<div class="panes split-money"><div class="pane left" data-scroll="left"><div class="hdr"><span>Overview</span></div>${moneyOverviewCore(snapshot)}</div><div class="pane right" data-scroll="right" data-money-right="${state.moneyView}">${moneyRight(snapshot)}</div></div></div>`;
    case "settings":
      return `<div class="screen" data-tab="settings"><div class="panes split-list"><div class="pane left" data-scroll="left">${settingsHeader(snapshot)}${settingsList(state.selection.settingsCategory)}</div><div class="pane right" data-scroll="right">${settingsDetail(snapshot, state.selection.settingsCategory)}</div></div></div>`;
    default: {
      const exhaustive: never = state.tab;
      return exhaustive;
    }
  }
}

function todaySheetTitle(card: TodayCard): string {
  switch (card) {
    case "weather":
      return "Weather";
    case "budget":
      return "Budget";
    case "glance":
      return "Today At A Glance";
    case "reminders":
      return "Reminders";
    case "coursera":
      return "Coursera";
    case "alerts":
      return "Alerts";
    default: {
      const exhaustive: never = card;
      return exhaustive;
    }
  }
}

function sheetHtml(snapshot: Snapshot): string {
  if (!state.sheet) return "";
  if (state.sheet.kind === "budget") {
    const budget = state.sheet;
    const title = budgetLineFor(snapshot, budget.id)?.name ?? budget.id;
    const pendingCount = budgetCategoryRows(snapshot, budget.id).filter(({ tx }) => tx.pending).length;
    return '<div class="sheet-layer"><button class="dim" data-action="close-sheet" type="button" aria-label="Close"></button>' +
      '<div class="sheet budget-sheet" role="dialog" aria-modal="true" aria-label="' + escapeHtml(title) + '">' +
      '<button type="button" class="grab" aria-label="Close" title="Close"></button><div class="sheet-top"><div class="title2">' + escapeHtml(title) + '</div>' +
      '<button class="text-btn" data-action="close-sheet" type="button">Done</button></div>' +
      '<label class="sr-only" for="budget-sheet-search">Search transactions</label>' +
      '<input id="budget-sheet-search" class="search" type="search" placeholder="Search merchant, category, or card" aria-label="Search transactions" value="' + escapeHtml(budget.query) + '" data-action="tx-search">' +
      '<div class="chips-row" role="group" aria-label="Filter transactions" data-hscroll>' +
      '<button type="button" class="fchip ' + (!budget.pendingOnly ? "on" : "") + '" data-action="tx-filter-all" aria-pressed="' + !budget.pendingOnly + '">All</button>' +
      (pendingCount > 0 || budget.pendingOnly
        ? '<button type="button" class="fchip ' + (budget.pendingOnly ? "on" : "") + '" data-action="tx-filter-pending" aria-pressed="' + budget.pendingOnly + '"><span class="dotp" aria-hidden="true"></span>Pending (' + pendingCount + ')</button>'
        : "") +
      '</div><div id="budget-sheet-results">' + renderBudgetCategoryResults(snapshot, budget.id) + '</div></div></div>';
  }
  if (isWide()) return "";
  if (state.sheet.kind === "today") {
    const title = todaySheetTitle(state.sheet.card);
    return `<div class="sheet-layer"><button class="dim" data-action="close-sheet" type="button" aria-label="Close"></button>
    <div class="sheet today-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <button type="button" class="grab" aria-label="Close" title="Close"></button>
      <div class="sheet-top"><div class="title2">${escapeHtml(title)}</div>
      <button class="text-btn" data-action="close-sheet" type="button">Done</button></div>
      <div class="today-sheet-body">${todayRight(snapshot)}</div>
    </div></div>`;
  }
  const found = findExercise(snapshot.today.workout, state.sheet.name);
  if (!found) return "";
  const { exercise, rounds, group } = found;
  const checked = readCheckedSets(snapshot.today.date, exercise.name, rounds);
  const chips = prescriptionLines(exercise).map((line) => `<span class="chip">${escapeHtml(line)}</span>`).join("");
  const restLabel = restChipText(exercise);
  const sets = checked
    .map(
      (on, index) =>
        `<button type="button" class="${on ? "on" : ""}" data-action="toggle-set" data-exercise="${escapeHtml(exercise.name)}" data-rounds="${rounds}" data-index="${index}" aria-label="Set ${index + 1} of ${rounds}${on ? ", done" : ""}"></button>`,
    )
    .join("");
  return `<div class="sheet-layer"><button class="dim" data-action="close-sheet" type="button" aria-label="Close"></button>
    <div class="sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(exercise.name)}">
      <button type="button" class="grab" aria-label="Close" title="Close"></button>
      <div class="sheet-top"><div>${pictureHtml(exercise, group, true)}<div class="small">${escapeHtml(group)}</div><div class="title2">${escapeHtml(exercise.name)}</div></div>
      <button class="text-btn" data-action="close-sheet" type="button">Done</button></div>
      <div class="chips">${chips}${restLabel ? `<span class="chip">${escapeHtml(restLabel)}</span>` : ""}${exercise.tempo ? `<span class="chip">Tempo: ${escapeHtml(exercise.tempo)}</span>` : ""}</div>
      ${cuesHtml(exercise)}
      ${exercise.pictureNote ? `<div class="small">${escapeHtml(exercise.pictureNote)}</div>` : ""}
      ${exercise.alternatives.length ? `<div class="small">or ${escapeHtml(exercise.alternatives.join(" · "))}</div>` : ""}
      <div class="sheet-actions"><div class="sets">${sets}</div><button class="btn" data-action="check-next-set" data-exercise="${escapeHtml(exercise.name)}" data-rounds="${rounds}" type="button">Check Off Set</button></div>${segmentButtonHtml(exercise, exercise.name)}${nextExerciseButton(snapshot, exercise.name)}<div id="rest-timer-sheet-slot">${restTimerHtml(getRestTimer())}</div>
    </div></div>`;
}

function authScreen(): string {
  const standalone = isStandaloneDisplay();
  return `<div class="shell"><div class="auth"><div class="auth-card">
    <h1>Sign In Again</h1>
    <p>Duo Hub could not load your private data. Your Cloudflare Access session may have expired.</p>
    <a class="btn" href="/" id="signin-same">Sign In Again</a>
    <a class="btn gray" href="/" target="_blank" rel="noopener">Open in Safari to finish login</a>
    <p>${standalone ? "This Home Screen app sometimes cannot finish Access login in its own view. Open the site in Safari, enter the email PIN, then return here." : "If the login page does not finish here, open the site in Safari and sign in with the email PIN."}</p>
  </div></div></div>`;
}

function loadingScreen(): string {
  return `<div class="shell"><div class="auth"><div class="auth-card"><div class="state-card">
    <div class="ico" aria-hidden="true"><span class="spinner"></span></div>
    <div><div class="t1">Loading Duo Hub</div><div class="t2">Fetching your latest workout, schedule, and finances…</div></div>
  </div></div></div></div>`;
}

function errorScreen(message: string): string {
  return `<div class="shell"><div class="auth"><div class="auth-card"><div class="state-card">
    <div class="ico" aria-hidden="true">!</div>
    <div><div class="t1">Could not load Duo Hub</div><div class="t2">${escapeHtml(message)} Next scheduled refresh: ${escapeHtml(nextRefreshLabel())}.</div></div>
  </div><button class="btn" data-action="reload" type="button">Try Again</button></div></div></div>`;
}

let renderedPaneTab: string | null = null;
let renderedPaneWide = false;

function captureScroll(): Record<string, PaneScroll> {
  const current = rememberPaneScrolls();
  capturedPaneTab = renderedPaneTab;
  capturedPaneWide = renderedPaneWide;
  return current;
}
let capturedPaneTab: string | null = null;
let capturedPaneWide = false;

function paneIdentity(snapshot: Snapshot, pane: string): { view: string; detail: string } {
  const base = scrollKey(state.tab, pane);
  const sel = state.selection;
  if (pane === "main") {
    if (state.tab === "settings" && state.settingsDetail) {
      return { view: base + ":detail:" + sel.settingsCategory, detail: "" };
    }
    if (state.tab === "money" && state.moneyView !== "overview") {
      return { view: base + ":" + state.moneyView, detail: state.txBudgetCategory ?? state.txCategory ?? "" };
    }
    return { view: base, detail: "" };
  }
  if (pane !== "right") {
    if (state.tab === "schedule") return { view: base, detail: sel.scheduleDate ?? snapshot.today.date };
    return { view: base, detail: "" };
  }
  switch (state.tab) {
    case "today":
      return { view: base, detail: selectedTodayCard(snapshot) };
    case "workouts":
      return { view: base, detail: selectedExercise(snapshot)?.exercise.name ?? "" };
    case "schedule": {
      const selected = selectedSchedule(snapshot);
      return { view: base, detail: selected ? JSON.stringify([selected.date, selected.block.start, selected.block.label]) : "" };
    }
    case "reminders":
      return {
        view: base,
        detail: state.remindersUi.selectedReminderId ?? "notes:" + (state.remindersUi.selectedDay ?? snapshot.today.date),
      };
    case "money":
      return {
        view: base,
        detail: JSON.stringify([state.moneyView, state.txBudgetCategory, state.txCategory]),
      };
    case "settings":
      return { view: base, detail: sel.settingsCategory };
    default:
      return { view: base, detail: "" };
  }
}

function restoreScroll(saved: Record<string, PaneScroll>): void {
  const persisted = readPaneScrolls();
  const wide = isWide();
  const sameLayout = capturedPaneTab === state.tab && capturedPaneWide === wide;
  root.querySelectorAll<HTMLElement>("[data-scroll]").forEach((node) => {
    const pane = node.dataset.scroll ?? "";
    const identity = paneIdentity(state.snapshot!, pane);
    node.dataset.scrollView = identity.view;
    node.dataset.scrollDetail = identity.detail;
    node.dataset.scrollTab = state.tab;
    node.dataset.scrollWide = String(wide);

    const previous = saved[pane];
    let top = 0;
    if (resetTabRender) {
      top = 0;
    } else if (sameLayout && previous) {
      if (previous.view === identity.view && previous.detail === identity.detail) {
        top = previous.top;
      } else if (pane === "main" && state.tab === "settings" && !state.settingsDetail) {
        // Returning from a folded Settings detail restores the list.
        top = paneScrolls.get(identity.view)?.top ?? 0;
      }
    } else {
      const remembered = paneScrolls.get(identity.view);
      if (remembered) {
        top = remembered.detail === identity.detail ? remembered.top : 0;
      } else if (identity.view === scrollKey(state.tab, pane) && capturedPaneTab === null) {
        top = persisted[identity.view] ?? 0;
      }
    }
    node.scrollTop = top;
    if (!wide && sameLayout && previous && previous.view !== identity.view && window.scrollY !== 0) window.scrollTo(window.scrollX, 0);
  });
  renderedPaneTab = state.tab;
  renderedPaneWide = wide;
  if (capturedPaneTab !== null && capturedPaneTab !== state.tab) {
    if (window.scrollX !== 0 || window.scrollY !== 0) window.scrollTo(0, 0);
  }
}

function ensureDefaults(snapshot: Snapshot): void {
  if (!state.selection.exercise || !findExercise(snapshot.today.workout, state.selection.exercise)) {
    state.selection.exercise = allExercises(snapshot.today.workout)[0]?.exercise.name ?? null;
  }
  const selected = selectedSchedule(snapshot);
  if (selected) {
    state.selection.scheduleDate = selected.date;
    state.selection.scheduleStart = selected.block.start;
    state.selection.scheduleLabel = selected.block.label;
  }
  state.selection.todayCard = selectedTodayCard(snapshot);
  if (!state.remindersUi.selectedDay) {
    state.remindersUi.selectedDay = snapshot.today.date;
  }
  persistSelection();
}


function updateSegmentTimerDom(): void {
  let slot = document.getElementById("segment-timer-slot");
  const timer = getSegmentTimer();
  if (!slot) {
    if (!timer) return;
    slot = document.createElement("div");
    slot.id = "segment-timer-slot";
    document.body.appendChild(slot);
  }
  const html = segmentTimerHtml(timer);
  if (slot.innerHTML !== html) slot.innerHTML = html;
}

setTimerSoundSettings(() => state.settings);

function findSegmentExercise(name: string) {
  const snapshot = state.snapshot;
  if (!snapshot) return null;
  return findExercise(snapshot.today.workout, name)?.exercise ?? null;
}

function updateRestTimerDom(): void {
  const html = restTimerHtml(getRestTimer());
  for (const id of ["rest-timer-slot", "rest-timer-detail-slot", "rest-timer-sheet-slot"]) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = html;
  }
}

let liveReminders: StoredRemindersSnapshot | null = null;
const baseReminders = new WeakMap<Snapshot, { reminders: RemindersSection | undefined; freshness: string | undefined }>();

function applyLiveReminders(): boolean {
  const snapshot = state.snapshot;
  if (!snapshot) return false;
  let base = baseReminders.get(snapshot);
  if (!base) {
    base = { reminders: snapshot.reminders, freshness: snapshot.freshness?.reminders };
    baseReminders.set(snapshot, base);
  }
  const next = withSelectedReminders(snapshot, base.reminders, base.freshness, liveReminders);
  const changed = JSON.stringify(snapshot.reminders ?? null) !== JSON.stringify(next.reminders ?? null);
  if (next.reminders) snapshot.reminders = next.reminders;
  else delete snapshot.reminders;
  if (next.freshness) snapshot.freshness = next.freshness;
  return changed;
}

setLiveRemindersListener((live) => {
  liveReminders = live;
  if (!applyLiveReminders()) return;
  if (!state.snapshot || state.authRequired) return;
  if (state.tab !== "reminders" && state.tab !== "today" && state.tab !== "settings") return;
  const active = document.activeElement as HTMLElement | null;
  if (active && (active.tagName === "TEXTAREA" || active.tagName === "INPUT" || active.tagName === "SELECT" || active.isContentEditable)) return;
  if (state.remindersUi.form || isSwipeDragging()) return;
  render();
});

function currentSheetKey(): string {
  const sheet = state.sheet;
  if (!sheet) return "";
  if (sheet.kind === "budget") return "budget:" + sheet.id;
  if (sheet.kind === "today") return "today:" + sheet.card;
  return "exercise:" + sheet.name;
}

type CalendarBase = Pick<Snapshot["today"], "glance" | "glanceItems" | "calendar">;
const calendarBases = new WeakMap<Snapshot, { base: CalendarBase; key?: string }>();
let liveCalendar: StoredCalendarSnapshot | null = null;

function applyLiveCalendar(): boolean {
  const snapshot = state.snapshot;
  if (!snapshot) return false;
  let entry = calendarBases.get(snapshot);
  if (!entry) {
    entry = { base: {
      glance: snapshot.today.glance,
      glanceItems: snapshot.today.glanceItems,
      calendar: snapshot.today.calendar,
    } };
    calendarBases.set(snapshot, entry);
  }
  const key = JSON.stringify([liveCalendar, calendarReferenceDate(snapshot)]);
  if (entry.key === key) return false;
  entry.key = key;
  const before = JSON.stringify([snapshot.today.glance, snapshot.today.glanceItems, snapshot.today.calendar]);
  const baseSnapshot: Snapshot = { ...snapshot, today: { ...snapshot.today, ...entry.base } };
  const selected = selectCalendar(baseSnapshot, liveCalendar);
  snapshot.today = selected
    ? withCalendar(baseSnapshot, selected, calendarReferenceDate(snapshot)).today
    : baseSnapshot.today;
  return before !== JSON.stringify([snapshot.today.glance, snapshot.today.glanceItems, snapshot.today.calendar]);
}

function renderLiveData(): void {
  if (!state.snapshot || state.authRequired) return;
  const active = document.activeElement as HTMLElement | null;
  if (active && (active.tagName === "TEXTAREA" || active.tagName === "INPUT" || active.tagName === "SELECT" || active.isContentEditable)) return;
  if (state.remindersUi.form || state.remindersUi.reminderForm || isSwipeDragging()) return;
  render();
}

setLiveCalendarListener((live) => {
  liveCalendar = live;
  const changed = applyLiveCalendar();
  if (changed && (state.tab === "today" || state.tab === "schedule")) renderLiveData();
});

setWeatherListener(() => {
  if (state.tab === "today") renderLiveData();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !state.authRequired) void refreshWeather();
});
window.addEventListener("offline", () => weatherOffline());
window.addEventListener("online", () => {
  if (!state.authRequired) void refreshWeather();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted && !state.authRequired) void refreshWeather();
});
setInterval(() => {
  if (document.visibilityState === "visible" && !state.authRequired) void refreshWeather();
}, 60 * 1000);
void refreshWeather();

function render(): void {
  applyLiveReminders();
  applyLiveCalendar();
  beforeSheetRender(root, state.tab);
  const saved = captureScroll();
  applyThemePreference(state.settings.theme);
  applyTextSize(state.settings.textSize);
  applyHighContrast(state.settings.highContrast);
  if (state.authRequired) {
    closeAttachmentViewer();
    root.innerHTML = authScreen();
    afterSheetRender(root, state.tab, "");
    return;
  }
  if (state.loading && !state.snapshot) {
    root.innerHTML = loadingScreen();
    afterSheetRender(root, state.tab, "");
    return;
  }
  if (!state.snapshot) {
    root.innerHTML = errorScreen(state.error ?? "Your data could not be loaded right now.");
    afterSheetRender(root, state.tab, "");
    return;
  }
  const snapshot = state.snapshot;
  ensureDefaults(snapshot);
  const wide = isWide();
  const body = wide ? wideScreen(snapshot) : `<div class="content" data-scroll="main">${paneContent(snapshot)}</div>`;
  root.innerHTML = `<div class="shell ${state.tab}"><div class="app">${body}${rail(state.tab)}${tabbar(state.tab)}${sheetHtml(snapshot)}</div></div>`;
  if (state.tab === "reminders") {
    recordCreatedReminderMatches();
    decorateReminderSections(root, state.remindersLocal, state.remindersUi.selectedDay);
  }
  restoreScroll(saved);
  // Lift modal forms out of scrolling panes so they cover the navigation rail.
  const app = root.querySelector<HTMLElement>(".app");
  if (app) root.querySelectorAll<HTMLElement>(".rem-form-layer").forEach((layer) => app.appendChild(layer));
  afterSheetRender(root, state.tab, currentSheetKey());
  bindSwipe(root, {
    currentTab: () => state.tab,
    setTab,
    selectTab: openTabFromSwitcher,
    closeSheet: () => {
      state.sheet = null;
      render();
      state.lastFocusEl?.focus({ preventScroll: true });
    },
    haptics: () => state.settings.haptics,
    haptic: () => hapticCheck(state.settings.haptics),
  });
  if (state.tab === "money") {
    bindChartScrub(root, snapshot.money.history, snapshot.today.date, state.nwRange);
  }
  if (state.tab === "reminders") {
    bindAgendaRowSwipes();
  }
  if (state.sheet) {
    const closeBtn = root.querySelector<HTMLElement>('.sheet [data-action="close-sheet"], .sheet button');
    closeBtn?.focus({ preventScroll: true });
  }
}

function recordCreatedReminderMatches(): void {
  if (!state.snapshot) return;
  const created = state.remindersLocal.createdReminders;
  if (!created) return;
  let changed = false;
  for (const [id, appleId] of matchCreatedReminders(created, state.snapshot.reminders?.items ?? [])) {
    const c = created[id];
    if (c && !c.dirty && c.matchedId !== appleId) {
      created[id] = { ...c, matchedId: appleId };
      changed = true;
    }
  }
  if (changed) void saveLocalRemindersState(state.remindersLocal);
}

function refreshSetButtons(exercise: string, rounds: number, date: string): void {
  const checked = readCheckedSets(date, exercise, rounds);
  const allDone = checked.length > 0 && checked.every(Boolean);
  root.querySelectorAll<HTMLButtonElement>(`[data-action="toggle-set"][data-exercise="${CSS.escape(exercise)}"]`).forEach((button) => {
    const index = Number(button.dataset.index);
    const on = checked[index] === true;
    button.classList.toggle("on", on);
    button.setAttribute("aria-label", `Set ${index + 1} of ${rounds}${on ? ", done" : ""}`);
    button.closest(".ex")?.classList.toggle("done", allDone);
  });
  const snapshot = state.snapshot;
  if (snapshot) {
    const workout = snapshot.today.workout;
    const groups: { title: string; moves: Exercise[]; rounds: number }[] = [
      { title: workout.warmupBlock?.title ?? "Warm-up", moves: workout.warmupBlock?.moves ?? [], rounds: 1 },
      ...workout.supersets.map((s) => ({ title: s.title, moves: s.exercises, rounds: s.rounds })),
      { title: "Finisher", moves: workout.finishers, rounds: 3 },
      { title: workout.cooldownBlock?.title ?? "Cool-down", moves: workout.cooldownBlock?.moves ?? [], rounds: 1 },
    ];
    for (const g of groups) {
      const node = root.querySelector<HTMLElement>(`[data-prog-group="${CSS.escape(g.title)}"]`);
      if (node) {
        const prog = sectionSetProgress(date, g.moves, g.rounds);
        node.innerHTML = `Sets done: <b>${prog.done}</b> of ${prog.total}`;
      }
    }
  }
}

async function refresh(): Promise<void> {
  if (!state.snapshot) {
    state.loading = true;
    render();
  }
  const outcome = await loadSnapshot();
  if (!remindersLoaded) await loadInitialReminders();
  state.loading = false;
  switch (outcome.kind) {
    case "ok":
      state.authRequired = false;
      state.error = null;
      state.refreshNotice = null;
      state.fromCache = outcome.fromCache;
      state.snapshot = outcome.result.snapshot;
      state.issues = outcome.result.issues.map((item) => `${item.path}: ${item.message}`);
      if (!state.snapshot) {
        state.error = outcome.result.issues[0]?.message ?? "Your latest data could not be read.";
      }
      break;
    case "auth":
      state.authRequired = true;
      break;
    case "offline":
      state.authRequired = false;
      state.fromCache = true;
      if (outcome.result?.snapshot) state.snapshot = outcome.result.snapshot;
      state.issues = outcome.result?.issues.map((item) => `${item.path}: ${item.message}`) ?? [];
      state.refreshNotice = state.snapshot ? (outcome.message ?? "Could not refresh right now. Showing your last saved data.") : null;
      state.error = state.snapshot ? null : (outcome.message ?? "No saved data is available offline.");
      break;
    case "error":
      state.authRequired = false;
      if (state.snapshot) {
        state.refreshNotice = outcome.message;
      } else {
        state.error = outcome.message;
      }
      break;
    default: {
      const exhaustive: never = outcome;
      throw new Error(`Unhandled load outcome: ${exhaustive}`);
    }
  }
  if (!state.bootstrapped) {
    state.tab = tabFromHash() ?? defaultOpenTab();
    state.bootstrapped = true;
  } else if (!state.authRequired) {
    void pollLiveReminders();
  }
  render();
}

function isSettingsCategory(value: string | undefined): value is SettingsCategory {
  return value === "appearance" || value === "haptics" || value === "text" || value === "tab" || value === "freshness" || value === "grok" || value === "signout";
}

root.addEventListener("click", (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>("[data-action]");
  if (!target) return;
  const action = target.dataset.action;
  switch (action) {
    case "tab": {
      const tab = target.dataset.tab;
      if (tab && isTab(tab)) openTabFromSwitcher(tab);
      break;
    }
    case "theme": {
      const theme = target.dataset.theme;
      if (theme === "system" || theme === "light" || theme === "dark") {
        state.settings.theme = theme;
        persistSettings();
        render();
      }
      break;
    }
    case "haptics":
      state.settings.haptics = !state.settings.haptics;
      persistSettings();
      target.classList.toggle("on", state.settings.haptics);
      target.setAttribute("aria-pressed", String(state.settings.haptics));
      break;
    case "timer-sound":
      state.settings.timerSound = !state.settings.timerSound;
      changeTimerSoundSetting(state.settings.timerSound);
      target.classList.toggle("on", state.settings.timerSound);
      target.setAttribute("aria-checked", String(state.settings.timerSound));
      persistSettings();
      break;
    case "high-contrast":
      state.settings.highContrast = !state.settings.highContrast;
      persistSettings();
      applyHighContrast(state.settings.highContrast);
      target.classList.toggle("on", state.settings.highContrast);
      target.setAttribute("aria-pressed", String(state.settings.highContrast));
      break;
    case "nw-range": {
      const days = Number(target.dataset.days);
      if (days === 30 || days === 90) {
        state.nwRange = days;
        render();
      }
      break;
    }
    case "filter-budget-cat": {
      const cat = target.dataset.category;
      if (!cat) break;
      if (!state.sheet) state.lastFocusEl = target;
      state.sheet = { kind: "budget", id: cat, query: "", pendingOnly: false };
      render();
      break;
    }
    case "tx-filter-all":
      if (state.sheet?.kind === "budget") {
        state.sheet.pendingOnly = false;
        render();
        break;
      }
      state.txCategory = null;
      state.txBudgetCategory = null;
      state.txPendingOnly = false;
      render();
      break;
    case "tx-filter-pending":
      if (state.sheet?.kind === "budget") {
        state.sheet.pendingOnly = !state.sheet.pendingOnly;
        render();
        break;
      }
      state.txPendingOnly = !state.txPendingOnly;
      render();
      break;
    case "tx-filter-cat": {
      const cat = target.dataset.category ?? null;
      state.txCategory = state.txCategory?.toLowerCase() === cat?.toLowerCase() ? null : cat;
      state.txBudgetCategory = null;
      render();
      break;
    }
    case "clear-tx-search":
      if (state.sheet?.kind === "budget") {
        state.sheet.query = "";
        state.sheet.pendingOnly = false;
        render();
        break;
      }
      state.txQuery = "";
      state.txCategory = null;
      state.txBudgetCategory = null;
      state.txPendingOnly = false;
      render();
      break;
    case "jump-now": {
      const snapshot = state.snapshot;
      if (!snapshot) break;
      if (isWide()) {
        state.selection.scheduleDate = snapshot.today.date;
        const today = scheduleDays(snapshot).find((d) => d.date === snapshot.today.date);
        if (today) {
          const blocks = classifyDayBlocks(today.blocks, today.date, zonedClock());
          const targetBlock = blocks.find((b) => b.phase === "current" || b.phase === "next") ?? blocks[0];
          if (targetBlock) {
            state.selection.scheduleStart = targetBlock.start;
            state.selection.scheduleLabel = targetBlock.label;
          }
        }
        persistSelection();
        render();
      }
      const nowRow = root.querySelector<HTMLElement>('.li[data-phase="current"], .li[data-phase="next"]');
      nowRow?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
      break;
    }
    case "show-all-steps": {
      event.stopPropagation();
      const rowKey = target.dataset.rowKey;
      if (!rowKey) break;
      state.expandedStepsFull[rowKey] = true;
      render();
      break;
    }
    case "next-exercise": {
      const name = target.dataset.exercise;
      const rounds = Number(target.dataset.rounds);
      const group = target.dataset.group ?? "";
      if (!name || !Number.isInteger(rounds)) break;
      state.selection.exercise = name;
      persistSelection();
      if (!isWide()) {
        state.sheet = { kind: "exercise", name, rounds, group };
      }
      render();
      break;
    }
    case "segment-start": {
      event.stopPropagation();
      const key = target.dataset.timerKey ?? "";
      const exercise = findSegmentExercise(key);
      const spec = exercise ? segmentSpec(exercise) : null;
      if (!spec) break;
      startSegmentTimer(spec, () => updateSegmentTimerDom(), undefined, () => updateSegmentTimerDom());
      break;
    }
    case "segment-pause":
      pauseSegmentTimer();
      updateSegmentTimerDom();
      break;
    case "segment-resume":
      resumeSegmentTimer(() => updateSegmentTimerDom(), undefined, () => updateSegmentTimerDom());
      break;
    case "segment-reset":
      resetSegmentTimer();
      updateSegmentTimerDom();
      break;
    case "segment-close":
      stopSegmentTimer();
      updateSegmentTimerDom();
      break;
    case "skip-rest":
      stopRestTimer();
      updateRestTimerDom();
      break;
    case "text-size": {
      const size = target.dataset.size;
      if (size === "default" || size === "large" || size === "xlarge") {
        state.settings.textSize = size;
        persistSettings();
        render();
      }
      break;
    }
    case "default-tab": {
      const tab = target.dataset.tab;
      if (tab === "automatic" || (tab && isTab(tab))) {
        state.settings.defaultTab = tab;
        persistSettings();
        render();
      }
      break;
    }
    case "settings-cat": {
      const cat = target.dataset.cat;
      if (!isSettingsCategory(cat)) break;
      state.selection.settingsCategory = cat;
      persistSelection();
      if (!isWide()) state.settingsDetail = true;
      render();
      break;
    }
    case "settings-back":
      state.settingsDetail = false;
      render();
      break;
    case "money-view": {
      const view = target.dataset.view;
      if (view === "overview" || view === "transactions" || view === "upcoming" || view === "accounts") {
        state.moneyView = view;
        persistSelection();
        render();
      }
      break;
    }
    case "open-exercise": {
      if ((event.target as HTMLElement).closest("[data-action='toggle-set'], [data-action='segment-start']")) break;
      const name = target.dataset.exercise;
      const rounds = Number(target.dataset.rounds);
      const group = target.dataset.group ?? "";
      if (!name || !Number.isInteger(rounds)) break;
      state.selection.exercise = name;
      persistSelection();
      if (isWide()) render();
      else {
        state.lastFocusEl = target;
        state.sheet = { kind: "exercise", name, rounds, group };
        render();
      }
      break;
    }
    case "today-card": {
      const card = target.dataset.card;
      if (card === "weather" || card === "budget" || card === "glance" || card === "reminders" || card === "coursera" || card === "alerts") {
        state.selection.todayCard = card;
        persistSelection();
        render();
      }
      break;
    }
    case "today-sheet": {
      const card = target.dataset.card;
      if (card === "weather" || card === "budget" || card === "glance" || card === "reminders" || card === "coursera" || card === "alerts") {
        state.selection.todayCard = card;
        persistSelection();
        state.lastFocusEl = target;
        state.sheet = { kind: "today", card };
        render();
      }
      break;
    }
    case "select-day": {
      const date = target.dataset.date;
      if (!date) break;
      state.selection.scheduleDate = date;
      state.selection.scheduleStart = null;
      state.selection.scheduleLabel = null;
      persistSelection();
      render();
      break;
    }
    case "select-block": {
      if ((event.target as HTMLElement).closest("[data-action='toggle-check']")) break;
      const date = target.dataset.date;
      const start = target.dataset.start;
      const label = target.dataset.label;
      if (!date || !start || !label) break;
      state.selection.scheduleDate = date;
      state.selection.scheduleStart = start;
      state.selection.scheduleLabel = label;
      persistSelection();
      render();
      break;
    }
    case "expand-block": {
      if ((event.target as HTMLElement).closest("[data-action='toggle-check'], [data-action='show-all-steps']")) break;
      const date = target.dataset.date;
      const start = target.dataset.start;
      const label = target.dataset.label;
      if (!date || !start || !label) break;
      const key = `${date}:${start}:${label}`;
      const opening = state.expandedSchedule !== key;
      state.expandedSchedule = opening ? key : null;
      render();
      if (opening) {
        const el = root.querySelector<HTMLElement>(`[data-check-row="${CSS.escape(key)}"]`);
        el?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
      }
      break;
    }
    case "close-sheet":
      state.sheet = null;
      render();
      state.lastFocusEl?.focus({ preventScroll: true });
      break;
    case "toggle-set": {
      event.stopPropagation();
      const snapshot = state.snapshot;
      const exercise = target.dataset.exercise;
      const rounds = Number(target.dataset.rounds);
      const index = Number(target.dataset.index);
      if (!snapshot || !exercise || !Number.isInteger(rounds) || !Number.isInteger(index)) break;
      const nextState = toggleCheckedSet(snapshot.today.date, exercise, rounds, index);
      hapticCheck(state.settings.haptics);
      refreshSetButtons(exercise, rounds, snapshot.today.date);
      if (nextState[index] === true) {
        const restSecs = exerciseRestSeconds(snapshot, exercise);
        if (restSecs > 0) {
          startRestTimer(restSecs, exercise, () => updateRestTimerDom(), () => {
            updateRestTimerDom();
          });
        }
      }
      break;
    }
    case "check-next-set": {
      const snapshot = state.snapshot;
      const exercise = target.dataset.exercise;
      const rounds = Number(target.dataset.rounds);
      if (!snapshot || !exercise || !Number.isInteger(rounds)) break;
      const checked = readCheckedSets(snapshot.today.date, exercise, rounds);
      const index = checked.findIndex((on) => !on);
      if (index >= 0) {
        toggleCheckedSet(snapshot.today.date, exercise, rounds, index);
        const restSecs = exerciseRestSeconds(snapshot, exercise);
        if (restSecs > 0) {
          startRestTimer(restSecs, exercise, () => updateRestTimerDom(), () => {
            updateRestTimerDom();
          });
        }
      }
      hapticCheck(state.settings.haptics);
      refreshSetButtons(exercise, rounds, snapshot.today.date);
      break;
    }
    case "toggle-check": {
      event.stopPropagation();
      const date = target.dataset.date;
      const start = target.dataset.start;
      const label = target.dataset.label;
      if (!date || !start || !label) break;
      const on = toggleScheduleCheck(date, start, label);
      hapticCheck(state.settings.haptics);
      const row = target.closest(".li");
      row?.classList.toggle("done", on);
      target.querySelector(".chk")?.classList.toggle("on", on);
      break;
    }
    case "reload":
      
      
void refresh();
      break;
    default:
      break;
  }
});

root.addEventListener("input", (event) => {
  const target = event.target as HTMLInputElement;
  if (target.dataset.action !== "tx-search") return;
  const snapshot = state.snapshot;
  if (!snapshot) return;
  if (state.sheet?.kind === "budget" && target.id === "budget-sheet-search") {
    state.sheet.query = target.value;
    const results = document.getElementById("budget-sheet-results");
    if (results) results.innerHTML = renderBudgetCategoryResults(snapshot, state.sheet.id);
    return;
  }
  state.txQuery = target.value;
  const container = document.getElementById("tx-results");
  if (container) {
    container.innerHTML = renderTransactionResults(snapshot);
  }
});

root.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.remindersUi.reminderForm) {
    event.preventDefault();
    state.remindersUi.reminderForm = null;
    render();
    return;
  }
  if (event.key === "Escape" && state.remindersUi.form) {
    event.preventDefault();
    state.remindersUi.form = null;
    render();
    return;
  }
  if (event.key === "Escape" && state.sheet) {
    event.preventDefault();
    state.sheet = null;
    render();
    state.lastFocusEl?.focus({ preventScroll: true });
    return;
  }
  if (event.key !== "Enter" && event.key !== " ") return;
  const target = event.target as HTMLElement | null;
  if (!target || target.tagName === "BUTTON" || target.tagName === "INPUT" || target.tagName === "A") return;
  const interactive = target.closest<HTMLElement>('[role="button"][data-action]');
  if (interactive) {
    event.preventDefault();
    interactive.click();
  }
});

window.addEventListener("hashchange", () => {
  const tab = tabFromHash();
  if (tab && tab !== state.tab) openTabFromSwitcher(tab);
});

window.matchMedia(WIDE_LANDSCAPE).addEventListener("change", () => {
  persistCurrentScrolls();
  render();
});
window.matchMedia("(min-width: 600px) and (orientation: portrait)").addEventListener("change", () => {
  persistCurrentScrolls();
  render();
});
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (state.settings.theme === "system") render();
});
window.addEventListener("orientationchange", () => {
  persistCurrentScrolls();
  render();
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js");
  });
}

if (navigator.storage?.persist) {
  void navigator.storage.persist();
}

let noteSyncTimer: number | null = null;
let undoToastTimer: number | null = null;
const pendingHideTimers = new Map<string, number>();

function updateNoteSaveBarDom(day: string): void {
  const bar = document.getElementById("work-note-save-bar");
  if (!bar) return;
  const note = state.remindersLocal.notes[day];
  let statusHtml = '<span class="rem-save-idle">Notes save automatically as you type</span>';
  if (note && (note.body.length > 0 || note.photos.length > 0)) {
    if (note.dirty || !note.syncedAt) {
      statusHtml = `<span class="rem-save-pending">${UI_ICONS.clock}Saved on phone · will sync</span>`;
    } else {
      statusHtml = `<span class="rem-save-synced">${UI_ICONS.cloud}Synced · ${escapeHtml(formatSyncTime(note.syncedAt))}</span>`;
    }
  }
  bar.innerHTML = `${statusHtml}<span class="rem-muted">Daily Note</span>`;
  updateNoteSectionSummary(state.remindersLocal, day);
}

function scheduleNoteSync(day: string): void {
  if (noteSyncTimer !== null) clearTimeout(noteSyncTimer);
  noteSyncTimer = window.setTimeout(async () => {
    noteSyncTimer = null;
    const note = state.remindersLocal.notes[day];
    if (!note || !note.dirty) return;
    const res = await pushNoteToRemote(note);
    if (res.synced) {
      note.dirty = false;
      note.revision = res.revision ?? note.revision;
      note.syncedAt = res.updatedAt ?? new Date().toISOString();
      state.remindersLocal.syncAvailable = true;
      await saveLocalRemindersState(state.remindersLocal);
      updateNoteSaveBarDom(day);
    }
  }, 1200);
}

function showUndoToast(toast: RemindersUiState["toast"]): void {
  if (undoToastTimer !== null) clearTimeout(undoToastTimer);
  state.remindersUi.toast = toast;
  render();
  if (toast) {
    undoToastTimer = window.setTimeout(() => {
      state.remindersUi.toast = null;
      undoToastTimer = null;
      render();
    }, 6000);
  }
}

function bindAgendaRowSwipes(): void {
  root.querySelectorAll<HTMLElement>("[data-agenda-swipe]").forEach((wrap) => {
    const id = wrap.dataset.agendaSwipe ?? "";
    let startX = 0;
    let startY = 0;
    let tracking = false;
    wrap.addEventListener("pointerdown", (ev) => {
      if ((ev.target as HTMLElement).closest("button")) return;
      startX = ev.clientX;
      startY = ev.clientY;
      tracking = true;
    });
    wrap.addEventListener("pointermove", (ev) => {
      if (!tracking) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 12) {
        tracking = false;
        return;
      }
      if (dx < -36 && state.remindersUi.swipedRowId !== id) {
        tracking = false;
        state.remindersUi.swipedRowId = id;
        render();
      } else if (dx > 36 && state.remindersUi.swipedRowId === id) {
        tracking = false;
        state.remindersUi.swipedRowId = null;
        render();
      }
    });
    wrap.addEventListener("pointerup", () => { tracking = false; });
    wrap.addEventListener("pointercancel", () => { tracking = false; });
  });
}

root.addEventListener("click", (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>("[data-action]");
  if (!target) return;
  const action = target.dataset.action;
  const snapshot = state.snapshot;

  if (action === "rem-section-toggle") {
    const id = target.dataset.section as ReminderSectionId | undefined;
    if (id) toggleReminderSection(root, id);
    return;
  }

  if (action === "created-open") {
    if (!snapshot) return;
    state.remindersUi.form = null;
    state.remindersUi.reminderForm = { day: todayPacific(), title: "", time: "", notes: "" };
    render();
    root.querySelector<HTMLInputElement>('[data-action="created-submit"] input[name="title"]')?.focus({ preventScroll: true });
    return;
  }

  if (action === "created-close") {
    state.remindersUi.reminderForm = null;
    render();
    return;
  }

  if (action === "created-edit") {
    const id = target.dataset.id ?? "";
    const c = state.remindersLocal.createdReminders?.[id];
    if (!c || !editableCreation(c)) return;
    let time = "";
    if (c.due && !c.allDay && c.due.includes("T")) {
      time = new Intl.DateTimeFormat("en-GB", {
        timeZone: "America/Los_Angeles", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      }).format(new Date(c.due));
    }
    state.remindersUi.form = null;
    state.remindersUi.reminderForm = {
      clientId: id, day: c.due?.slice(0, 10) || todayPacific(), title: c.title, time, notes: c.notes ?? "",
    };
    render();
    root.querySelector<HTMLInputElement>('[data-action="created-submit"] input[name="title"]')?.focus({ preventScroll: true });
    return;
  }

  if (action === "created-remove") {
    const id = target.dataset.id ?? "";
    const c = state.remindersLocal.createdReminders?.[id];
    if (!c) return;
    const removed = removeCreation(c);
    if (!removed) return;
    if (state.remindersUi.selectedReminderId === "created:" + id) state.remindersUi.selectedReminderId = null;
    void storeCreatedReminder(removed);
    return;
  }

  if (action === "rem-toggle") {
    const id = target.dataset.id;
    if (!id || !snapshot) return;
    const merged = mergeReminders(snapshot, state.remindersLocal).allItems.find((r) => r.id === id);
    if (!merged) return;
    const nextDone = !merged.completed;
    const check = {
      reminderId: id,
      due: merged.due,
      completed: nextDone,
      updatedAt: new Date().toISOString(),
      dirty: true,
    };
    state.remindersLocal.reminderChecks[id] = check;
    hapticCheck(state.settings.haptics);
    void saveLocalRemindersState(state.remindersLocal);
    render();
    void pushReminderCheckToRemote(check, { title: merged.title, list: merged.list }).then(async (ok) => {
      if (ok && state.remindersLocal.reminderChecks[id]) {
        state.remindersLocal.reminderChecks[id].dirty = false;
        await saveLocalRemindersState(state.remindersLocal);
        if (state.tab === "reminders" && document.activeElement?.tagName !== "TEXTAREA") render();
      }
    });
    return;
  }

  if (action === "rem-select") {
    const id = target.dataset.id ?? null;
    state.remindersUi.selectedReminderId = state.remindersUi.selectedReminderId === id ? null : id;
    render();
    return;
  }

  if (action === "rem-clear-select") {
    state.remindersUi.selectedReminderId = null;
    render();
    return;
  }

  if (action === "rem-toggle-shopping") {
    state.remindersUi.shoppingOpen = !state.remindersUi.shoppingOpen;
    render();
    return;
  }

  if (action === "rem-toggle-upcoming") {
    state.remindersUi.upcomingOpen = !state.remindersUi.upcomingOpen;
    render();
    return;
  }

  if (action === "agenda-open-add") {
    state.remindersUi.swipedRowId = null;
    state.remindersUi.form = {
      mode: "add",
      source: "manual",
      title: "",
      time: "",
      group: "your_tasks",
      details: "",
    };
    render();
    root.querySelector<HTMLInputElement>('.rem-form input[name="title"]')?.focus({ preventScroll: true });
    return;
  }

  if (action === "agenda-edit") {
    const id = target.dataset.id;
    const source = target.dataset.source === "work" ? "work" : "manual";
    if (!id || !snapshot) return;
    const item = mergeWorkAgenda(snapshot, state.remindersLocal, state.remindersUi.selectedDay).find((i) => i.id === id);
    if (!item) return;
    state.remindersUi.swipedRowId = null;
    state.remindersUi.form = {
      mode: "edit",
      source,
      id,
      title: item.title,
      time: item.time ?? "",
      group: item.group === "maybe" ? "general" : item.group,
      details: item.detail ?? "",
    };
    render();
    root.querySelector<HTMLInputElement>('.rem-form input[name="title"]')?.focus({ preventScroll: true });
    return;
  }

  if (action === "agenda-close-form") {
    state.remindersUi.form = null;
    render();
    return;
  }

  if (action === "agenda-pick-group") {
    const grp = target.dataset.group as "your_tasks" | "track" | "general" | undefined;
    if (!grp || !state.remindersUi.form) return;
    state.remindersUi.form.group = grp;
    const formEl = target.closest("form");
    if (formEl) {
      const hidden = formEl.querySelector<HTMLInputElement>('input[name="group"]');
      if (hidden) hidden.value = grp;
      formEl.querySelectorAll<HTMLButtonElement>('[data-action="agenda-pick-group"]').forEach((b) => {
        const on = b.dataset.group === grp;
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
    }
    return;
  }

  if (action === "agenda-reveal") {
    const id = target.dataset.id ?? null;
    state.remindersUi.swipedRowId = state.remindersUi.swipedRowId === id ? null : id;
    render();
    return;
  }

  if (action === "agenda-row-tap") {
    if (state.remindersUi.swipedRowId) {
      state.remindersUi.swipedRowId = null;
      render();
    }
    return;
  }

  if (action === "agenda-toggle-done") {
    const id = target.dataset.id;
    const source = target.dataset.source;
    if (!id || !snapshot) return;
    hapticCheck(state.settings.haptics);
    const ts = new Date().toISOString();
    if (source === "manual") {
      const m = state.remindersLocal.manualItems[id];
      if (!m) return;
      m.completed = !m.completed;
      m.updatedAt = ts;
      m.dirty = true;
      void saveLocalRemindersState(state.remindersLocal);
      render();
      void pushManualItemToRemote(m).then(async (ok) => {
        if (ok) { m.dirty = false; await saveLocalRemindersState(state.remindersLocal); }
      });
    } else {
      const item = mergeWorkAgenda(snapshot, state.remindersLocal, state.remindersUi.selectedDay).find((i) => i.id === id);
      if (!item) return;
      const prev = state.remindersLocal.overrides[id];
      const nextOv = {
        sourceId: id,
        notionPageId: item.notionPageId ?? prev?.notionPageId ?? null,
        hidden: false,
        doneOverride: !item.done,
        titleOverride: prev?.titleOverride ?? null,
        timeOverride: prev?.timeOverride ?? null,
        groupOverride: prev?.groupOverride ?? null,
        detailsOverride: prev?.detailsOverride ?? null,
        overriddenFields: prev?.overriddenFields ?? [],
        revision: (prev?.revision ?? 0) + 1,
        updatedAt: ts,
        dirty: true,
      };
      state.remindersLocal.overrides[id] = nextOv;
      void saveLocalRemindersState(state.remindersLocal);
      render();
      void pushOverrideToRemote(nextOv).then(async (ok) => {
        if (ok) { nextOv.dirty = false; await saveLocalRemindersState(state.remindersLocal); }
      });
    }
    return;
  }

  if (action === "agenda-remove") {
    const id = target.dataset.id;
    const source = target.dataset.source === "work" ? "work" : "manual";
    if (!id || !snapshot) return;
    const item = mergeWorkAgenda(snapshot, state.remindersLocal, state.remindersUi.selectedDay).find((i) => i.id === id);
    if (!item) return;
    const ts = new Date().toISOString();
    state.remindersUi.swipedRowId = null;
    if (source === "manual") {
      const m = state.remindersLocal.manualItems[id];
      if (!m) return;
      m.deletedAt = ts;
      m.updatedAt = ts;
      m.dirty = true;
      void saveLocalRemindersState(state.remindersLocal);
      showUndoToast({ id, title: item.title, source: "manual", subtitle: "Removed from your agenda." });
      void pushManualItemToRemote(m).then(async (ok) => {
        if (ok) { m.dirty = false; await saveLocalRemindersState(state.remindersLocal); }
      });
    } else {
      const prev = state.remindersLocal.overrides[id];
      const nextOv = {
        sourceId: id,
        notionPageId: item.notionPageId ?? prev?.notionPageId ?? null,
        hidden: true,
        doneOverride: prev?.doneOverride ?? null,
        titleOverride: prev?.titleOverride ?? null,
        timeOverride: prev?.timeOverride ?? null,
        groupOverride: prev?.groupOverride ?? null,
        detailsOverride: prev?.detailsOverride ?? null,
        overriddenFields: prev?.overriddenFields ?? [],
        revision: (prev?.revision ?? 0) + 1,
        updatedAt: ts,
        dirty: true,
      };
      state.remindersLocal.overrides[id] = nextOv;
      void saveLocalRemindersState(state.remindersLocal);
      showUndoToast({ id, title: item.title, source: "work", subtitle: "Queued Doesn’t apply for Notion." });
      const timer = window.setTimeout(() => {
        pendingHideTimers.delete(id);
        const cur = state.remindersLocal.overrides[id];
        if (!cur || !cur.hidden) return;
        void pushOverrideToRemote(cur, { queueNotionDoesntApply: true, title: item.title }).then(async (ok) => {
          if (ok) { cur.dirty = false; await saveLocalRemindersState(state.remindersLocal); }
        });
      }, 5500);
      pendingHideTimers.set(id, timer);
    }
    return;
  }

  if (action === "agenda-undo") {
    const id = target.dataset.id;
    const source = target.dataset.source === "work" ? "work" : "manual";
    if (!id) return;
    const ts = new Date().toISOString();
    if (source === "manual") {
      const m = state.remindersLocal.manualItems[id];
      if (m) {
        m.deletedAt = null;
        m.updatedAt = ts;
        m.dirty = true;
        void saveLocalRemindersState(state.remindersLocal);
        void pushManualItemToRemote(m).then(async (ok) => {
          if (ok) { m.dirty = false; await saveLocalRemindersState(state.remindersLocal); }
        });
      }
    } else {
      const pending = pendingHideTimers.get(id);
      if (pending !== undefined) {
        clearTimeout(pending);
        pendingHideTimers.delete(id);
      }
      const ov = state.remindersLocal.overrides[id];
      if (ov) {
        ov.hidden = false;
        ov.updatedAt = ts;
        ov.dirty = true;
        void saveLocalRemindersState(state.remindersLocal);
        void pushOverrideToRemote(ov, { queueNotionRestore: pending === undefined }).then(async (ok) => {
          if (ok) { ov.dirty = false; await saveLocalRemindersState(state.remindersLocal); }
        });
      }
    }
    showUndoToast(null);
    return;
  }

  if (action === "note-indent" || action === "note-outdent" || action === "note-toggle-bullet") {
    applyNoteOp(action === "note-indent" ? "indent" : action === "note-outdent" ? "outdent" : "toggle");
    return;
  }

  if (action === "note-focus") {
    setReminderSectionCollapsed(root, "notes", false);
    const ta = document.getElementById("work-note-textarea") as HTMLTextAreaElement | null;
    ta?.focus();
    return;
  }

  if (action === "note-pick-photo") {
    setReminderSectionCollapsed(root, "notes", false);
    const inp = document.getElementById("work-note-photo-input") as HTMLInputElement | null;
    inp?.click();
    return;
  }

  if (action === "note-pick-file") {
    setReminderSectionCollapsed(root, "notes", false);
    (document.getElementById("work-note-file-input") as HTMLInputElement | null)?.click();
    return;
  }

  if (action === "note-open-attachment") {
    const day = target.dataset.day;
    const attachmentId = target.dataset.photoId;
    if (!day || !attachmentId) return;
    const note = state.remindersLocal.notes[day];
    if (note) openAttachmentViewer(note.photos, attachmentId, day);
    return;
  }

  if (action === "note-remove-photo") {
    const day = target.dataset.day;
    const photoId = target.dataset.photoId;
    if (!day || !photoId) return;
    const note = state.remindersLocal.notes[day];
    if (!note) return;
    note.photos = note.photos.filter((p) => p.id !== photoId).map((p, idx) => ({ ...p, position: idx }));
    note.updatedAt = new Date().toISOString();
    note.dirty = true;
    void saveLocalRemindersState(state.remindersLocal);
    render();
    scheduleNoteSync(day);
    return;
  }

  if (action === "note-select-day") {
    const day = target.dataset.day;
    if (!day) return;
    state.remindersUi.selectedDay = day;
    state.remindersUi.selectedReminderId = null;
    render();
    return;
  }
});

root.addEventListener("input", (event) => {
  const target = event.target as HTMLElement;
  const editorEl = (target.closest?.("#work-note-textarea") as HTMLElement | null) ?? (target.id === "work-note-textarea" ? target : null);
  if (!editorEl) return;
  const day = editorEl.dataset.day || state.remindersUi.selectedDay || state.snapshot?.today.date || "";
  if (!day) return;
  const prev = state.remindersLocal.notes[day];
  const ts = new Date().toISOString();
  state.remindersLocal.notes[day] = {
    day,
    body: readEditorBody(editorEl),
    photos: prev?.photos ?? [],
    revision: prev?.revision ?? 0,
    updatedAt: ts,
    syncedAt: prev?.syncedAt ?? null,
    dirty: true,
  };
  void saveLocalRemindersState(state.remindersLocal);
  updateNoteSaveBarDom(day);
  scheduleNoteSync(day);
});

root.addEventListener("change", (event) => {
  const target = event.target as HTMLInputElement;
  if (target.dataset.action === "note-date-pick" && target.value) {
    state.remindersUi.selectedDay = target.value;
    state.remindersUi.selectedReminderId = null;
    render();
    return;
  }
  if ((target.dataset.action === "note-photo-input" || target.dataset.action === "note-file-input") && target.files && target.files.length > 0) {
    const day = target.dataset.day || state.remindersUi.selectedDay || state.snapshot?.today.date || "";
    if (!day) return;
    const files = [...target.files];
    const allowFiles = target.dataset.action === "note-file-input";
    void (async () => {
      const prev = state.remindersLocal.notes[day];
      const existingPhotos = prev?.photos ? [...prev.photos] : [];
      const room = Math.max(0, MAX_NOTE_PHOTOS - existingPhotos.length);
      const errors: string[] = [];
      for (const file of files.slice(0, room)) {
        const compressed = await compressPhotoFile(file, allowFiles);
        if ((allowFiles || (file.type && !file.type.startsWith("image/"))) && compressed.dataUrl.length > MAX_ATTACHMENT_DATA_CHARS) {
          errors.push(file.name + " is too large to attach. Choose a file smaller than about 1 MB.");
          continue;
        }
        compressed.position = existingPhotos.length;
        existingPhotos.push(compressed);
      }
      const ts = new Date().toISOString();
      state.remindersLocal.notes[day] = {
        day,
        body: prev?.body ?? "",
        photos: existingPhotos,
        revision: prev?.revision ?? 0,
        updatedAt: ts,
        syncedAt: prev?.syncedAt ?? null,
        dirty: true,
      };
      await saveLocalRemindersState(state.remindersLocal);
      render();
      scheduleNoteSync(day);
      if (errors.length) {
        const message = document.createElement("p");
        message.className = "rem-media-error";
        message.setAttribute("role", "alert");
        message.textContent = errors.join(" ");
        root.querySelector(".rem-note-card .rem-media")?.appendChild(message);
      }
    })();
  }
});

root.addEventListener("input", (event) => {
  const target = event.target as HTMLInputElement | HTMLTextAreaElement;
  const formEl = target.closest?.('[data-action="created-submit"]');
  const form = state.remindersUi.reminderForm;
  if (!formEl || !form) return;
  if (target.name === "title" || target.name === "time" || target.name === "notes") form[target.name] = target.value;
});

root.addEventListener("change", (event) => {
  const target = event.target as HTMLInputElement;
  const form = state.remindersUi.reminderForm;
  if (form && target.closest?.('[data-action="created-submit"]') && target.name === "time") form.time = target.value;
});

root.addEventListener("submit", (event) => {
  const createdForm = (event.target as HTMLElement).closest<HTMLFormElement>('[data-action="created-submit"]');
  if (createdForm) {
    event.preventDefault();
    const form = state.remindersUi.reminderForm;
    if (!form) return;
    const fd = new FormData(createdForm);
    const title = String(fd.get("title") ?? "").trim();
    const time = String(fd.get("time") ?? "").trim();
    const notes = String(fd.get("notes") ?? "").trim();
    const titleInput = createdForm.querySelector<HTMLInputElement>('input[name="title"]');
    if (!title) {
      titleInput?.setCustomValidity("Enter a title.");
      titleInput?.reportValidity();
      titleInput?.addEventListener("input", () => titleInput.setCustomValidity(""), { once: true });
      return;
    }
    let c: CreatedReminder | null;
    if (form.clientId) {
      const previous = state.remindersLocal.createdReminders?.[form.clientId];
      c = previous ? editCreation(previous, title, time, notes) : null;
    } else {
      if (!reminderDue(todayPacific(), time)) return;
      c = newCreation(title, time, notes);
    }
    if (!c) {
      state.remindersUi.reminderForm = null;
      render();
      return;
    }
    state.remindersUi.reminderForm = null;
    void storeCreatedReminder(c);
    return;
  }
  const formEl = (event.target as HTMLElement).closest<HTMLFormElement>('[data-action="agenda-submit-form"]');
  if (!formEl || !state.remindersUi.form) return;
  event.preventDefault();
  const fd = new FormData(formEl);
  const title = String(fd.get("title") ?? "").trim();
  const time = String(fd.get("time") ?? "").trim() || null;
  const group = (String(fd.get("group") ?? "your_tasks") as "your_tasks" | "track" | "general");
  const details = String(fd.get("details") ?? "").trim() || null;
  if (!title) return;

  const form = state.remindersUi.form;
  const day = state.remindersUi.selectedDay || state.snapshot?.today.date || "";
  const ts = new Date().toISOString();

  if (form.mode === "add") {
    const item = {
      id: newId(),
      day,
      title,
      time,
      group,
      details,
      completed: false,
      deletedAt: null,
      revision: 1,
      updatedAt: ts,
      dirty: true,
    };
    state.remindersLocal.manualItems[item.id] = item;
    state.remindersUi.form = null;
    void saveLocalRemindersState(state.remindersLocal);
    render();
    void pushManualItemToRemote(item).then(async (ok) => {
      if (ok) { item.dirty = false; await saveLocalRemindersState(state.remindersLocal); }
    });
  } else if (form.source === "manual" && form.id) {
    const m = state.remindersLocal.manualItems[form.id];
    if (m) {
      m.title = title;
      m.time = time;
      m.group = group;
      m.details = details;
      m.revision += 1;
      m.updatedAt = ts;
      m.dirty = true;
      state.remindersUi.form = null;
      void saveLocalRemindersState(state.remindersLocal);
      render();
      void pushManualItemToRemote(m).then(async (ok) => {
        if (ok) { m.dirty = false; await saveLocalRemindersState(state.remindersLocal); }
      });
    }
  } else if (form.source === "work" && form.id) {
    const prev = state.remindersLocal.overrides[form.id];
    const nextOv = {
      sourceId: form.id,
      notionPageId: prev?.notionPageId ?? null,
      hidden: false,
      doneOverride: prev?.doneOverride ?? null,
      titleOverride: title,
      timeOverride: time,
      groupOverride: group,
      detailsOverride: details,
      overriddenFields: ["title", "time", "group", "details"],
      revision: (prev?.revision ?? 0) + 1,
      updatedAt: ts,
      dirty: true,
    };
    state.remindersLocal.overrides[form.id] = nextOv;
    state.remindersUi.form = null;
    void saveLocalRemindersState(state.remindersLocal);
    render();
    void pushOverrideToRemote(nextOv).then(async (ok) => {
      if (ok) { nextOv.dirty = false; await saveLocalRemindersState(state.remindersLocal); }
    });
  }
});

let initialRemindersLoad: Promise<void> | null = null;
let remindersLoaded = false;

function loadInitialReminders(): Promise<void> {
  if (!initialRemindersLoad) {
    initialRemindersLoad = loadLocalRemindersState().then((local) => {
      state.remindersLocal = local;
      remindersLoaded = true;
    });
  }
  return initialRemindersLoad;
}

async function runCreatedReminderSync(pull = false): Promise<void> {
  const before = JSON.stringify(state.remindersLocal.createdReminders ?? {});
  const result = await syncCreatedReminders(
    () => state.remindersLocal,
    () => saveLocalRemindersState(state.remindersLocal),
    pull,
  );
  if (result.conflict) {
    state.remindersUi.reminderForm = null;
    showCreatedReminderNotice("This reminder has already been added to Apple Reminders or changed on another device.");
  }
  const changed = before !== JSON.stringify(state.remindersLocal.createdReminders ?? {});
  if (state.snapshot && !state.remindersUi.form && (changed || result.conflict) && (state.tab === "reminders" || state.tab === "today")) {
    const active = document.activeElement as HTMLElement | null;
    if (active?.id === "work-note-textarea") return;
    const form = root.querySelector<HTMLElement>('[data-action="created-submit"]');
    const focusName = form && active && form.contains(active) ? (active as HTMLInputElement).name : "";
    render();
    if (focusName) root.querySelector<HTMLElement>('[data-action="created-submit"] [name="' + focusName + '"]')?.focus({ preventScroll: true });
  }
}

function showCreatedReminderNotice(message: string): void {
  document.getElementById("created-reminder-notice")?.remove();
  const el = document.createElement("div");
  el.id = "created-reminder-notice";
  el.className = "rem-toast glass";
  el.setAttribute("role", "status");
  el.textContent = message;
  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), 6000);
}

async function storeCreatedReminder(c: CreatedReminder): Promise<void> {
  await loadInitialReminders();
  state.remindersLocal.createdReminders ??= {};
  state.remindersLocal.createdReminders[c.clientId] = c;
  render();
  await saveLocalRemindersState(state.remindersLocal);
  await runCreatedReminderSync(false);
}

function preserveCreatedReminders(next: RemindersLocalState): RemindersLocalState {
  return { ...next, createdReminders: state.remindersLocal.createdReminders ?? next.createdReminders ?? {} };
}

let remindersSyncRunning: Promise<void> | null = null;

function initRemindersSync(): Promise<void> {
  if (!remindersSyncRunning) {
    remindersSyncRunning = doInitRemindersSync().finally(() => { remindersSyncRunning = null; });
  }
  return remindersSyncRunning;
}

function visibleRemindersSignature(): string {
  if (state.tab === "reminders") return JSON.stringify(state.remindersLocal);
  if (state.tab === "today") {
    const l = state.remindersLocal;
    return JSON.stringify([l.reminderChecks, l.createdReminders ?? {}]);
  }
  return "";
}

async function doInitRemindersSync(): Promise<void> {
  await loadInitialReminders();
  const rerenderIfChanged = (before: string): void => {
    if (before === visibleRemindersSignature()) return;
    if (state.snapshot && document.activeElement?.tagName !== "TEXTAREA" && document.activeElement?.tagName !== "INPUT") render();
  };
  let before = visibleRemindersSignature();
  const flushed = await flushDirtyChanges(state.remindersLocal);
  before = visibleRemindersSignature();
  state.remindersLocal = preserveCreatedReminders(flushed);
  const pulled = await pullRemoteState(state.remindersLocal);
  state.remindersLocal = preserveCreatedReminders(pulled);
  await saveLocalRemindersState(state.remindersLocal);
  rerenderIfChanged(before);
  await runCreatedReminderSync(true);
}

window.addEventListener("online", () => {
  // An in-flight sync may have started while the device was still offline.
  const running = remindersSyncRunning;
  if (running) void running.catch(() => undefined).then(() => initRemindersSync());
  else void initRemindersSync();
});

document.addEventListener("visibilitychange", () => {
  if (!remindersLoaded) return;
  if (document.visibilityState === "hidden") {
    void flushDirtyChanges(state.remindersLocal);
    void syncCreatedReminders(() => state.remindersLocal, () => saveLocalRemindersState(state.remindersLocal), false);
  } else {
    void runCreatedReminderSync(true);
    if (!state.authRequired) void pollLiveReminders();
  }
});

setInterval(() => {
  if (remindersLoaded && document.visibilityState === "visible") {
    const items = Object.values(state.remindersLocal.createdReminders ?? {});
    if (items.some((c) => c.dirty || (!c.deletedAt && !c.matchedId))) void runCreatedReminderSync(true);
  }
}, 60_000);
setInterval(() => {
  if (document.visibilityState === "visible" && !state.authRequired) void pollLiveReminders();
}, 60_000);

registerCreatedRemindersSource(() => remindersLoaded ? state.remindersLocal.createdReminders : undefined);
void initRemindersSync();

void refresh();
function patchTimeSensitiveUi(): void {
  const snapshot = state.snapshot;
  if (!snapshot || isSwipeDragging() || state.sheet !== null) return;
  if (state.tab !== "schedule") return;
  const clock = zonedClock();
  const today = scheduleDays(snapshot).find((d) => d.date === snapshot.today.date);
  if (!today) return;
  const blocks = classifyDayBlocks(today.blocks, today.date, clock);
  for (const b of blocks) {
    const rowKey = `${today.date}:${b.start}:${b.label}`;
    const row = root.querySelector<HTMLElement>(`[data-check-row="${CSS.escape(rowKey)}"]`);
    if (!row) continue;
    const checked = isScheduleChecked(today.date, b.start, b.label);
    const done = b.phase === "done" || checked;
    row.dataset.phase = b.phase;
    row.classList.toggle("done", done);
    row.classList.toggle("current", !done && b.phase === "current");
    row.classList.toggle("next", !done && b.phase === "next");
  }
}

setInterval(() => {
  patchTimeSensitiveUi();
}, 30_000);

// segment-timer-slot-clicks: the floating timer lives on document.body, outside #app.
document.addEventListener("click", (event) => {
  const slot = document.getElementById("segment-timer-slot");
  if (!slot || !(event.target instanceof Node) || !slot.contains(event.target)) return;
  const target = (event.target as HTMLElement).closest<HTMLElement>("[data-action]");
  const action = target?.dataset.action;
  if (action === "segment-pause") {
    pauseSegmentTimer();
    updateSegmentTimerDom();
  } else if (action === "segment-resume") {
    resumeSegmentTimer(() => updateSegmentTimerDom(), undefined, () => updateSegmentTimerDom());
    updateSegmentTimerDom();
  } else if (action === "segment-reset") {
    resetSegmentTimer();
    updateSegmentTimerDom();
  } else if (action === "segment-close") {
    stopSegmentTimer();
    updateSegmentTimerDom();
  }
});

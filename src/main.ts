import "./styles.css";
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
  formatRecurringAmount,
} from "./format";
import { glyphSvg, sectionTone } from "./glyphs";
import { ICONS } from "./icons";
import { isStandaloneDisplay, loadSnapshot } from "./load";
import { groupUpcoming, historyWindow, historyX, monthTicks, recentTransactions, type UpcomingItem } from "./money";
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
import { applyTextSize, hapticCheck, readSettings, writeSettings, type HubSettings } from "./settings";
import { readCheckedSets, toggleCheckedSet } from "./sets";
import { bindSwipe } from "./swipe";
import { applyThemePreference } from "./theme";
import {
  classifyDayBlocks,
  formatLongDate,
  formatMoneyUpdated,
  formatMonthTitle,
  formatUpdatedStamp,
  staleLevel,
  zonedClock,
} from "./time";
import type {
  ClassifiedBlock,
  Exercise,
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
  { id: "text", label: "Text size", hint: "Default" },
  { id: "tab", label: "Default tab", hint: "Today" },
  { id: "freshness", label: "Data freshness", hint: "Per source" },
  { id: "grok", label: "Open Grok", hint: "grok.com" },
  { id: "signout", label: "Sign out", hint: "" },
];

const WIDE_LANDSCAPE = "(min-width: 700px) and (orientation: landscape)";

type SheetState =
  | { kind: "exercise"; name: string; rounds: number; group: string }
  | { kind: "today"; card: TodayCard };

interface AppState {
  tab: TabId;
  settings: HubSettings;
  snapshot: Snapshot | null;
  issues: string[];
  fromCache: boolean;
  authRequired: boolean;
  error: string | null;
  moneyView: MoneyView;
  txQuery: string;
  sheet: SheetState | null;
  expandedSchedule: string | null;
  bootstrapped: boolean;
  selection: HubSelection;
  settingsDetail: boolean;
}

const storedSelection = readSelection();

const state: AppState = {
  tab: "today",
  settings: readSettings(),
  snapshot: null,
  issues: [],
  fromCache: false,
  authRequired: false,
  error: null,
  moneyView: storedSelection.moneyView,
  txQuery: "",
  sheet: null,
  expandedSchedule: null,
  bootstrapped: false,
  selection: storedSelection,
  settingsDetail: false,
};

const rootElement = document.querySelector<HTMLDivElement>("#app");
if (!rootElement) throw new Error("Missing #app");
const root = rootElement;

applyThemePreference(state.settings.theme);
applyTextSize(state.settings.textSize);

function isTab(value: string): value is TabId {
  return value === "today" || value === "workouts" || value === "schedule" || value === "money" || value === "settings";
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

function persistCurrentScrolls(): void {
  const saved = readPaneScrolls();
  root.querySelectorAll<HTMLElement>("[data-scroll]").forEach((node) => {
    saved[scrollKey(state.tab, node.dataset.scroll ?? "main")] = node.scrollTop;
  });
  writePaneScrolls(saved);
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

function staleBanner(snapshot: Snapshot): string {
  const level = staleLevel(snapshot.generatedAt);
  if (level === "fresh" && state.issues.length === 0 && !state.fromCache) return "";
  const stamp = formatUpdatedStamp(snapshot.generatedAt);
  if (level === "stale") {
    return `<div class="banner stale" role="status">Showing data from ${escapeHtml(stamp.replace(/^Updated /, ""))}. Refresh when you are back online.</div>`;
  }
  if (level === "aging" || state.fromCache) {
    return `<div class="banner" role="status">Showing data from ${escapeHtml(stamp.replace(/^Updated /, ""))}.</div>`;
  }
  if (state.issues.length > 0) {
    return `<div class="banner" role="status">Some snapshot fields were skipped. Showing the rest of the data.</div>`;
  }
  return "";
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
    <div class="row-between"><div class="kicker">Money · ${escapeHtml(monthWord(money.month))} budget</div><div class="small">Day ${escapeHtml(String(money.dayOfMonth ?? ""))} of ${escapeHtml(String(money.daysInMonth ?? ""))}</div></div>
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

function weatherLine(snapshot: Snapshot): string {
  const weather = snapshot.today.weather;
  if (!weather) return "";
  const high = weather.high ? `High ${weather.high}` : "";
  const low = weather.low ? `Low ${weather.low}` : "";
  return [high, low].filter(Boolean).join(" · ");
}

function weatherCard(snapshot: Snapshot, mode: TodayCardMode = "plain"): string {
  const weather = snapshot.today.weather;
  if (!weather) return "";
  const selected = mode === "select" && state.selection.todayCard === "weather" ? "selected" : "";
  const tap = mode === "sheet" ? "tappable" : "";
  return `<div class="card weather-card ${selected} ${tap}"${todayCardAction("weather", mode)}><div class="weather-icon" aria-hidden="true">☀</div><div class="grow">
    <div class="kicker">Weather</div>
    <div class="title3">${escapeHtml(weatherLine(snapshot))}</div>
    ${weather.summary ? `<div class="sub">${escapeHtml(weather.summary)}</div>` : ""}
  </div>${cardChevron(mode)}</div>`;
}

function glanceCard(snapshot: Snapshot, mode: TodayCardMode = "plain"): string {
  if (!snapshot.today.glance) return "";
  const selected = mode === "select" && state.selection.todayCard === "glance" ? "selected" : "";
  const tap = mode === "sheet" ? "tappable" : "";
  const body = mode === "select" ? snapshot.today.glance.slice(0, 90) + (snapshot.today.glance.length > 90 ? "…" : "") : snapshot.today.glance;
  return `<div class="card glance-card ${selected} ${tap}"${todayCardAction("glance", mode)}><div class="grow"><div class="kicker">Today at a glance</div><div class="body">${escapeHtml(body)}</div></div>${cardChevron(mode)}</div>`;
}

function nextUpRow(snapshot: Snapshot): string {
  const clock = zonedClock();
  const day = snapshot.schedule.days.find((item) => item.date === snapshot.today.date);
  const blocks = classifyDayBlocks(day?.blocks ?? [], snapshot.today.date, clock);
  const next = blocks.find((block) => block.phase === "current" || block.phase === "next") ?? blocks.find((block) => block.phase === "upcoming");
  if (!next) return "";
  const workoutish = (next.kind ?? "").toLowerCase().includes("workout") || next.label === snapshot.today.workout.name;
  const tab = workoutish ? "workouts" : "schedule";
  return `<button class="nextup" type="button" data-action="tab" data-tab="${tab}">
    <div class="grow"><div class="n">Next up · ${escapeHtml(next.timeLabel)} ${escapeHtml(scheduleShortTitle(next))}</div><div class="s">Opens ${tab === "workouts" ? "Workouts" : "Schedule"} · optional link only</div></div>
    <span class="chev">›</span>
  </button>`;
}

function reminderRows(items: Reminder[]): string {
  return items
    .map((item) => `<div class="li"><span class="rdot"></span><div class="grow"><div class="n">${escapeHtml(item.title)}</div>${item.detail ? `<div class="s">${escapeHtml(item.detail)}</div>` : ""}</div></div>`)
    .join("");
}

function remindersSection(snapshot: Snapshot, mode: TodayCardMode = "plain"): string {
  const items = snapshot.today.reminders.filter((item) => item.kind !== "alert");
  if (items.length === 0) return "";
  if (mode === "select") {
    const selected = state.selection.todayCard === "reminders" ? "selected" : "";
    return `<div class="card today-pick ${selected}" data-action="today-card" data-card="reminders"><div class="kicker">Reminders</div><div class="body">${escapeHtml(items[0]?.title ?? "")}</div><div class="sub">${items.length} reminder${items.length === 1 ? "" : "s"}</div></div>`;
  }
  if (mode === "sheet") {
    return `<div class="hdr"><span>Reminders</span></div><div class="card tappable reminders-card"${todayCardAction("reminders", "sheet")}><div class="grow group-plain">${reminderRows(items)}</div><span class="chev" aria-hidden="true">›</span></div>`;
  }
  return `<div class="hdr"><span>Reminders</span></div><div class="group">${reminderRows(items)}</div>`;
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
  if (snapshot.today.weather) cards.push("weather");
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
  return `${todayHeader(snapshot)}${weatherCard(snapshot, "select")}${budgetCard(snapshot, "select")}${glanceCard(snapshot, "select")}${remindersSection(snapshot, "select")}${courseraSection(snapshot, true)}${alertsSection(snapshot, true)}${nextUpRow(snapshot)}`;
}

function weatherDailyFacts(snapshot: Snapshot): string {
  const weather = snapshot.today.weather;
  if (!weather) return "";
  const rows = [
    weather.high ? `<div class="li"><div class="t">High</div><div class="grow"><div class="n">${escapeHtml(weather.high)}</div></div></div>` : "",
    weather.low ? `<div class="li"><div class="t">Low</div><div class="grow"><div class="n">${escapeHtml(weather.low)}</div></div></div>` : "",
    weather.summary ? `<div class="li"><div class="t">Conditions</div><div class="grow"><div class="n">${escapeHtml(weather.summary)}</div></div></div>` : "",
  ].filter(Boolean);
  return rows.join("");
}

function todayWeatherDetail(snapshot: Snapshot): string {
  const weather = snapshot.today.weather;
  if (!weather) return `<div class="empty-card"><p>No weather in this snapshot.</p></div>`;
  const hours = (weather.hourly ?? [])
    .map((hour) => `<div class="li"><div class="t">${escapeHtml(hour.time)}</div><div class="grow"><div class="n">${escapeHtml(hour.temp)}</div>${hour.summary ? `<div class="s">${escapeHtml(hour.summary)}</div>` : ""}</div></div>`)
    .join("");
  const daily = weatherDailyFacts(snapshot);
  return `<div class="hdr"><span>Weather detail</span><span>Daily</span></div>
    <div class="card weather-card"><div class="weather-icon" aria-hidden="true">☀</div><div class="grow">
      <div class="kicker">Weather</div>
      <div class="title2">${escapeHtml(weatherLine(snapshot))}</div>
      ${weather.summary ? `<div class="body">${escapeHtml(weather.summary)}</div>` : ""}
    </div></div>
    ${hours ? `<div class="hdr"><span>Hourly</span></div><div class="group">${hours}</div>` : daily ? `<div class="hdr"><span>Daily</span></div><div class="group">${daily}</div>` : ""}`;
}

function todayBudgetDetail(snapshot: Snapshot): string {
  const money = snapshot.money;
  const facts = budgetPaceFacts(snapshot);
  const status = budgetStatusText(facts.spent, money.target, money.cap);
  const allowance = facts.remainingTarget > 0 ? formatMoneyExact(facts.dailyAllowance) : formatMoneyExact(0);
  return `<div class="hdr"><span>Budget detail</span><span>${escapeHtml(monthWord(facts.currentMonth))}</span></div>
    <div class="card">
      <div class="body">${escapeHtml(status)}</div>
      <div class="sub">Daily allowance left: ${escapeHtml(allowance)} · ${escapeHtml(String(facts.daysLeft))} days left</div>
    </div>
    <div class="hdr"><span>Spending by category</span></div>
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
      return `<div class="hdr"><span>Today at a glance</span></div><div class="card"><div class="body">${escapeHtml(snapshot.today.glance ?? "")}</div></div>`;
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
  return `${todayHeader(snapshot)}${weatherCard(snapshot, "sheet")}${budgetCard(snapshot, "sheet")}${glanceCard(snapshot, "sheet")}${nextUpRow(snapshot)}${remindersSection(snapshot, "sheet")}${courseraSection(snapshot)}${alertsSection(snapshot)}`;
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

function exerciseRow(snapshot: Snapshot, exercise: Exercise, rounds: number, group: string): string {
  const checked = readCheckedSets(snapshot.today.date, exercise.name, rounds);
  const selected = isWide() && selectedExercise(snapshot)?.exercise.name === exercise.name;
  const lines = prescriptionLines(exercise).map((line) => `<div class="m">${escapeHtml(line)}</div>`).join("");
  const restLabel = restChipText(exercise);
  const rest = restLabel ? `<div class="chips tight"><span class="chip">${escapeHtml(restLabel)}</span></div>` : "";
  const alt = exercise.alternatives[0] || exercise.alt ? `<div class="alt">or ${escapeHtml(exercise.alternatives[0] ?? exercise.alt ?? "")}</div>` : "";
  const sets = checked
    .map(
      (on, index) =>
        `<button type="button" class="${on ? "on" : ""}" data-action="toggle-set" data-exercise="${escapeHtml(exercise.name)}" data-rounds="${rounds}" data-index="${index}" aria-label="Set ${index + 1} of ${rounds}${on ? ", done" : ""}"></button>`,
    )
    .join("");
  return `<div class="ex ${selected ? "selected" : ""}" role="button" tabindex="0" data-action="open-exercise" data-exercise="${escapeHtml(exercise.name)}" data-rounds="${rounds}" data-group="${escapeHtml(group)}">${pictureHtml(exercise, group)}<div class="grow"><div class="n">${escapeHtml(exercise.name)}</div>${lines}${rest}${alt}</div><div class="sets">${sets}</div></div>`;
}

function moveGroup(snapshot: Snapshot, title: string, time: string | undefined, moves: Exercise[], rounds: number): string {
  if (moves.length === 0 && !time) return "";
  const rows = moves.map((exercise) => exerciseRow(snapshot, exercise, rounds, title)).join("");
  return `<div class="ghdr"><span>${escapeHtml(title)}</span><span>${escapeHtml(time ?? "")}</span></div>${rows ? `<div class="group">${rows}</div>` : ""}`;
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
      return `<div class="ghdr"><span>${escapeHtml(superset.title)}</span><span>${escapeHtml(supersetMeta(superset.rounds, superset.restSec))}</span></div>
        <div class="group">${rows}</div>`;
    })
    .join("");
  const notes = workout.notes.length
    ? `<div class="hdr"><span>Notes</span></div><div class="card">${workout.notes.map((note) => `<div class="body">${escapeHtml(note)}</div>`).join("")}</div>`
    : "";
  const badDay = workout.badDay ? `<div class="hdr"><span>Bad-day minimum</span></div><div class="card"><div class="body">${escapeHtml(workout.badDay)}</div></div>` : "";
  return `${workoutHeader(snapshot)}${intro}
    ${moveGroup(snapshot, workout.warmupBlock?.title ?? "Warm-up", workout.warmupBlock?.time ?? workout.warmup, workout.warmupBlock?.moves ?? [], 1)}
    ${badDay}
    ${supersets}
    ${moveGroup(snapshot, "Finisher", undefined, workout.finishers, 3)}
    ${moveGroup(snapshot, workout.cooldownBlock?.title ?? "Cool-down", workout.cooldownBlock?.time ?? workout.cooldown, workout.cooldownBlock?.moves ?? [], 1)}
    ${notes}`;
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
  return `<div class="hdr"><span>Selected move</span><span>${escapeHtml(group)}</span></div>
    <div class="card detail-card">
      <div class="detail-top">${pictureHtml(exercise, group, true)}<div class="grow"><div class="kicker">${escapeHtml(group)}</div><div class="title2">${escapeHtml(exercise.name)}</div></div></div>
      <div class="chips">${chips}${restLabel ? `<span class="chip">${escapeHtml(restLabel)}</span>` : ""}${exercise.tempo ? `<span class="chip">Tempo: ${escapeHtml(exercise.tempo)}</span>` : ""}</div>
      ${cuesHtml(exercise)}
      ${exercise.pictureNote ? `<div class="small">${escapeHtml(exercise.pictureNote)}</div>` : ""}
      ${exercise.alternatives.length ? `<div class="small">or ${escapeHtml(exercise.alternatives.join(" · "))}</div>` : ""}
      <div class="sheet-actions"><div class="sets">${sets}</div></div>
    </div>`;
}

function workoutPane(snapshot: Snapshot): string {
  return workoutList(snapshot);
}

function sparkline(snapshot: Snapshot): string {
  const window = historyWindow(snapshot.money.history, snapshot.today.date);
  if (!window || window.points.length < 2) return "";
  const values = window.points.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const coords = window.points
    .map((point) => {
      const x = historyX(point.date, window.start, window.end);
      const y = 50 - ((point.value - min) / span) * 42;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const ticks = monthTicks(window.start, window.end)
    .map((tick) => `<span style="left:${tick.x.toFixed(1)}%">${escapeHtml(tick.label)}</span>`)
    .join("");
  const caption = window.historySince
    ? `History since ${window.historySince}`
    : `${window.start} – ${window.end}`;
  return `<svg class="spark" viewBox="0 0 100 56" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="var(--tint)" stroke-width="2" points="${coords}"/></svg>
    <div class="spark-ticks">${ticks}</div>
    <div class="small">${escapeHtml(caption)}</div>`;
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
      const tone = pct > 100 ? "over" : pct > 85 ? "near" : "";
      return `<div class="brow"><div class="top"><span class="nm">${escapeHtml(line.name)}</span><span class="num"><b>${escapeHtml(formatMoneyExact(line.spent))}</b> / ${escapeHtml(formatMoney(line.budget))}</span></div><div class="bar"><i class="${tone}" style="width:${clampPercent(pct)}%"></i></div></div>`;
    })
    .join("");
}

function moneyOverviewCore(snapshot: Snapshot): string {
  const money = snapshot.money;
  const net = money.netWorth
    ? `<div class="card"><div class="kicker">Net worth · assets minus liabilities</div>
        <div class="nw"><div class="big">${escapeHtml(formatAccountBalance(money.netWorth.value))}</div></div>
        ${money.netWorth.delta !== undefined ? `<div class="delta ${money.netWorth.delta < 0 ? "down" : ""}">${money.netWorth.delta >= 0 ? "▲" : "▼"} ${escapeHtml(formatAccountBalance(Math.abs(money.netWorth.delta)))}${money.netWorth.since ? ` since ${escapeHtml(money.netWorth.since)}` : ""}</div>` : ""}
        ${money.netWorth.trendNote ? `<div class="small">${escapeHtml(money.netWorth.trendNote)}</div>` : ""}
        ${sparkline(snapshot)}
        <div class="tiles">
          ${money.assets !== undefined ? `<div class="tile"><div class="l">Assets</div><div class="v">${escapeHtml(formatAccountBalance(money.assets))}</div><div class="d">Cash + investments</div></div>` : ""}
          ${money.liabilities !== undefined ? `<div class="tile"><div class="l">Liabilities</div><div class="v">${escapeHtml(formatAccountBalance(money.liabilities))}</div><div class="d">Loans + cards</div></div>` : ""}
        </div></div>`
    : "";
  return `${net}
    <div class="hdr"><span>Budget pace</span><span>Day ${escapeHtml(String(money.dayOfMonth ?? ""))} of ${escapeHtml(String(money.daysInMonth ?? ""))}</span></div>
    ${budgetCard(snapshot)}
    <div class="hdr"><span>Spending vs budget</span></div><div class="group">${budgetBars(snapshot)}</div>`;
}

function moneyOverview(snapshot: Snapshot): string {
  return `${moneyOverviewCore(snapshot)}${moneyAnalysis(snapshot)}`;
}

function moneyAnalysis(snapshot: Snapshot): string {
  const insights = moneyInsights(snapshot);
  if (insights.length === 0) return `<div class="empty-card"><p>Not enough snapshot data for an analysis.</p></div>`;
  const rows = insights
    .map((insight, index) => `<div class="insight"><span class="ibadge">${index + 1}</span><div class="body">${escapeHtml(insight.text)}</div></div>`)
    .join("");
  return `<div class="hdr"><span>Brief analysis</span><span>Generated from your data</span></div>
    <div class="card analysis">${rows}</div>
    <div class="small">Based on data from ${escapeHtml(formatUpdatedStamp(snapshot.generatedAt).replace(/^Updated /, ""))}. Not advice.</div>`;
}

function moneyTransactions(snapshot: Snapshot): string {
  const query = state.txQuery.trim().toLowerCase();
  const loaded = recentTransactions(snapshot.money.transactions);
  const items = loaded.filter((item) => {
    if (!query) return true;
    return [item.merchant, item.category, item.accountLast4 ?? ""].join(" ").toLowerCase().includes(query);
  });
  const groups = new Map<string, typeof items>();
  for (const item of items) {
    const list = groups.get(item.date) ?? [];
    list.push(item);
    groups.set(item.date, list);
  }
  const body = [...groups.entries()]
    .map(([date, rows]) => {
      const list = rows
        .map((item) => {
          const letter = item.merchant.slice(0, 1).toUpperCase();
          const amount = `${item.amount > 0 ? "+" : "−"}${formatAccountBalance(Math.abs(item.amount))}`;
          return `<div class="tx"><div class="ic">${escapeHtml(letter)}</div><div class="grow"><div class="n">${escapeHtml(item.merchant)}</div><div class="s">${escapeHtml(item.category)}${item.accountLast4 ? ` · ··${escapeHtml(item.accountLast4)}` : ""}${item.pending ? ' · <span class="pending">Pending</span>' : ""}</div></div><div class="val ${item.amount > 0 ? "amt pos" : ""}">${escapeHtml(amount)}</div></div>`;
        })
        .join("");
      return `<div class="dayhdr"><span>${escapeHtml(formatLongDate(date))}</span></div><div class="group">${list}</div>`;
    })
    .join("");
  const countLabel = snapshot.money.transactions.length > loaded.length ? `${loaded.length} most recent` : `${loaded.length} loaded`;
  return `<div class="hdr"><span>Transactions</span><span>${countLabel}</span></div>
    <input class="search" data-action="tx-search" type="search" placeholder="Merchant, category, or account" value="${escapeHtml(state.txQuery)}">
    ${body || '<div class="empty-card"><p>No matching transactions.</p></div>'}`;
}

function upcomingRow(item: UpcomingItem): string {
  const cadence = item.cadence ? item.cadence : "";
  const due = item.due ? `Due ${item.due}` : "No due date";
  const flags = [item.estimated ? "estimated" : "", item.approx ? "approx" : ""].filter(Boolean).join(" · ");
  const amount = item.cadence ? formatRecurringAmount(item.amount, item.cadence, item.approx) : formatMoneyExact(item.amount);
  return `<div class="li"><div class="grow"><div class="n">${escapeHtml(item.name)}</div><div class="s">${escapeHtml([due, cadence, flags].filter(Boolean).join(" · "))}</div></div><div class="val">${escapeHtml(amount)}</div></div>`;
}

function upcomingGroup(title: string, items: UpcomingItem[]): string {
  if (items.length === 0) return "";
  return `<div class="hdr"><span>${escapeHtml(title)}</span></div><div class="group">${items.map(upcomingRow).join("")}</div>`;
}

function moneyUpcoming(snapshot: Snapshot): string {
  const groups = groupUpcoming(snapshot.money, snapshot.today.date);
  const body = `${upcomingGroup("Next 7 days", groups.next7)}${upcomingGroup("This month", groups.thisMonth)}${upcomingGroup("Later", groups.later)}`;
  return `<div class="hdr"><span>Upcoming</span><span>Monthly recurring ${escapeHtml(formatMoneyExact(groups.monthlyTotal))}</span></div>
    ${body || '<div class="empty-card"><p>No recurring bills in this snapshot.</p></div>'}`;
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
  const rowKey = `${date}:${block.start}:${block.label}`;
  const expanded = !selectable && state.expandedSchedule === rowKey;
  const detail = expanded && longDetail ? `<div class="s">${escapeHtml(longDetail)}</div>` : "";
  const check = checkable
    ? `<button class="chk-hit" type="button" data-action="toggle-check" data-date="${escapeHtml(date)}" data-start="${escapeHtml(block.start)}" data-label="${escapeHtml(block.label)}" aria-label="Check off ${escapeHtml(title)}"><span class="chk ${checked || done ? "on" : ""}"></span></button>`
    : "";
  const select = selectable
    ? ` data-action="select-block" data-date="${escapeHtml(date)}" data-start="${escapeHtml(block.start)}" data-label="${escapeHtml(block.label)}"`
    : longDetail
      ? ` data-action="expand-block" data-date="${escapeHtml(date)}" data-start="${escapeHtml(block.start)}" data-label="${escapeHtml(block.label)}"`
      : "";
  return `<div class="li ${phaseClass} ${selected ? "selected" : ""} ${expanded ? "open" : ""}"${select} data-check-row="${escapeHtml(rowKey)}"><div class="t">${escapeHtml(block.timeLabel)}</div><div class="grow"><div class="n">${escapeHtml(title)}${badge}</div>${detail}</div>${check}</div>`;
}

function scheduleHeader(snapshot: Snapshot): string {
  return `${staleBanner(snapshot)}
    <div class="large"><div class="date">Today and the next 6 days</div><h1>Schedule</h1><div class="meta">${updatedMeta(snapshot)}</div></div>`;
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
  if (!day) return '<div class="empty-card"><p>No schedule days in this snapshot.</p></div>';
  const blocks = classifyDayBlocks(day.blocks, day.date, clock);
  return `<div class="hdr"><span>${escapeHtml(formatLongDate(day.date))}</span><span>${escapeHtml(day.date === snapshot.today.date ? snapshot.today.dayType : "")}</span></div>
    <div class="group">${blocks.map((block) => scheduleRow(block, day.date, day.date === snapshot.today.date, selectable)).join("")}</div>`;
}

function scheduleDetail(snapshot: Snapshot): string {
  const selected = selectedSchedule(snapshot);
  if (!selected) return `<div class="empty-card"><p>No block selected.</p></div>`;
  const { date, block } = selected;
  const done = block.phase === "done" || isScheduleChecked(date, block.start, block.label);
  return `<div class="hdr"><span>Selected block</span><span>${escapeHtml((block.kind ?? "block").toUpperCase())}</span></div>
    <div class="card">
      <div class="kicker">${escapeHtml(formatLongDate(date))} · ${escapeHtml(block.timeLabel)}${done ? " · Done" : ""}</div>
      <div class="title2">${escapeHtml(scheduleShortTitle(block))}</div>
      ${scheduleLongDetail(block) ? `<div class="body">${escapeHtml(scheduleLongDetail(block) ?? "")}</div>` : ""}
      <div class="chips">${block.kind ? `<span class="chip">Kind: ${escapeHtml(block.kind)}</span>` : ""}<span class="chip">${escapeHtml(block.timeLabel)}</span></div>
    </div>`;
}

function schedulePane(snapshot: Snapshot): string {
  const clock = zonedClock();
  const body = scheduleDays(snapshot)
    .map((day) => {
      const blocks = classifyDayBlocks(day.blocks, day.date, clock);
      return `<div class="dayblock"><h2>${escapeHtml(formatLongDate(day.date))}</h2><div class="group">${blocks.map((block) => scheduleRow(block, day.date, day.date === snapshot.today.date, false)).join("")}</div></div>`;
    })
    .join("");
  return `${scheduleHeader(snapshot)}${body || '<div class="empty-card"><p>No schedule days in this snapshot.</p></div>'}`;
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
    return `<button class="li ${on} ${danger}" type="button" data-action="settings-cat" data-cat="${item.id}"><div class="grow"><div class="n">${escapeHtml(item.label)}</div>${settingsCategoryHint(item.id) ? `<div class="s">${escapeHtml(settingsCategoryHint(item.id))}</div>` : ""}</div><span class="chev">›</span></button>`;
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
      return `<div class="hdr"><span>Appearance</span><span>Live preview</span></div>
        <div class="seg" role="group" aria-label="Appearance">${themeButtons}</div>
        <div class="small">System follows the iPhone appearance. The preview updates as soon as you pick one.</div>
        <div class="preview-pair">
          <div class="preview light-preview"><b>Light</b><span>White background · gray cards</span></div>
          <div class="preview dark-preview"><b>Dark</b><span>True black · dark cards</span></div>
        </div>`;
    case "haptics":
      return `<div class="hdr"><span>Haptics</span></div>
        <div class="group"><div class="li"><div class="grow"><div class="n">Haptics</div><div class="s">On check-off and tab swipe</div></div><button class="toggle ${state.settings.haptics ? "on" : ""}" type="button" data-action="haptics" aria-pressed="${state.settings.haptics}"></button></div></div>`;
    case "text":
      return `<div class="hdr"><span>Text size</span></div>
        <div class="group">
          ${(["default", "large", "xlarge"] as const)
            .map((size) => `<button class="li ${state.settings.textSize === size ? "selected" : ""}" type="button" data-action="text-size" data-size="${size}"><div class="grow"><div class="n">${size === "default" ? "Default" : size === "large" ? "Large" : "Extra Large"}</div></div></button>`)
            .join("")}
        </div>
        <div class="card"><div class="body">Sample sentence: the hub keeps labels readable at this size.</div></div>`;
    case "tab":
      return `<div class="hdr"><span>Default tab</span></div>
        <div class="group">
          ${(["automatic", "today", "workouts", "schedule", "money", "settings"] as const)
            .map((tab) => `<button class="li ${state.settings.defaultTab === tab ? "selected" : ""}" type="button" data-action="default-tab" data-tab="${tab}"><div class="grow"><div class="n">${tab === "automatic" ? "Automatic" : TABS.find((item) => item.id === tab)?.label ?? tab}</div>${tab === "automatic" ? `<div class="s">Automatic opens Today.</div>` : ""}</div></button>`)
            .join("")}
        </div>`;
    case "freshness": {
      const freshness = snapshot.freshness;
      return `<div class="hdr"><span>Data freshness</span></div>
        <div class="group">
          ${freshnessRow("Workout", "Morning rundown", freshness?.workout)}
          ${freshnessRow("Schedule", "Day schedule", freshness?.schedule)}
          ${freshnessRow("Money", "Finance refresh", freshness?.money ?? snapshot.money.updatedAt)}
          ${freshnessRow("TSP", "Monthly", freshness?.tsp)}
        </div>`;
    }
    case "grok":
      return `<div class="hdr"><span>Open Grok</span></div>
        <div class="grok"><a class="btn" href="https://grok.com/" target="_blank" rel="noopener noreferrer">Open Grok</a><div class="small">Opens the Grok app if installed, otherwise grok.com</div></div>`;
    case "signout":
      return `<div class="hdr"><span>Sign out</span></div>
        <div class="group"><a class="li" href="/cdn-cgi/access/logout"><div class="grow"><div class="n">Sign out</div></div></a></div>`;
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
      return "Today at a glance";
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
  if (!state.sheet || isWide()) return "";
  if (state.sheet.kind === "today") {
    const title = todaySheetTitle(state.sheet.card);
    return `<div class="sheet-layer"><button class="dim" data-action="close-sheet" type="button" aria-label="Close"></button>
    <div class="sheet today-sheet" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <div class="grab"></div>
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
      <div class="grab"></div>
      <div class="sheet-top"><div>${pictureHtml(exercise, group, true)}<div class="small">${escapeHtml(group)}</div><div class="title2">${escapeHtml(exercise.name)}</div></div>
      <button class="text-btn" data-action="close-sheet" type="button">Done</button></div>
      <div class="chips">${chips}${restLabel ? `<span class="chip">${escapeHtml(restLabel)}</span>` : ""}${exercise.tempo ? `<span class="chip">Tempo: ${escapeHtml(exercise.tempo)}</span>` : ""}</div>
      ${cuesHtml(exercise)}
      ${exercise.pictureNote ? `<div class="small">${escapeHtml(exercise.pictureNote)}</div>` : ""}
      ${exercise.alternatives.length ? `<div class="small">or ${escapeHtml(exercise.alternatives.join(" · "))}</div>` : ""}
      <div class="sheet-actions"><div class="sets">${sets}</div><button class="btn" data-action="check-next-set" data-exercise="${escapeHtml(exercise.name)}" data-rounds="${rounds}" type="button">Check off set</button></div>
    </div></div>`;
}

function authScreen(): string {
  const standalone = isStandaloneDisplay();
  return `<div class="shell"><div class="auth"><div class="auth-card">
    <h1>Sign in again</h1>
    <p>Duo Hub could not load the private snapshot. The Cloudflare Access session may have expired.</p>
    <a class="btn" href="/" id="signin-same">Sign in again</a>
    <a class="btn gray" href="/" target="_blank" rel="noopener">Open in Safari to finish login</a>
    <p>${standalone ? "This Home Screen app sometimes cannot finish Access login in its own view. Open the site in Safari, enter the email PIN, then return here." : "If the login page does not finish here, open the site in Safari and sign in with the email PIN."}</p>
  </div></div></div>`;
}

function errorScreen(message: string): string {
  return `<div class="shell"><div class="auth"><div class="auth-card"><h1>Duo Hub</h1><p>${escapeHtml(message)}</p><button class="btn" data-action="reload" type="button">Try again</button></div></div></div>`;
}

function captureScroll(): Record<string, number> {
  const saved: Record<string, number> = {};
  root.querySelectorAll<HTMLElement>("[data-scroll]").forEach((node) => {
    saved[node.dataset.scroll ?? ""] = node.scrollTop;
  });
  return saved;
}

function restoreScroll(saved: Record<string, number>): void {
  const persisted = readPaneScrolls();
  root.querySelectorAll<HTMLElement>("[data-scroll]").forEach((node) => {
    const pane = node.dataset.scroll ?? "";
    if (pane in saved) node.scrollTop = saved[pane];
    else {
      const key = scrollKey(state.tab, pane);
      if (key in persisted) node.scrollTop = persisted[key];
    }
  });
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
  persistSelection();
}

function render(): void {
  const saved = captureScroll();
  applyThemePreference(state.settings.theme);
  applyTextSize(state.settings.textSize);
  if (state.authRequired) {
    root.innerHTML = authScreen();
    return;
  }
  if (!state.snapshot) {
    root.innerHTML = errorScreen(state.error ?? "Loading Duo Hub…");
    return;
  }
  const snapshot = state.snapshot;
  ensureDefaults(snapshot);
  const wide = isWide();
  const body = wide ? wideScreen(snapshot) : `<div class="content" data-scroll="main">${paneContent(snapshot)}</div>`;
  root.innerHTML = `<div class="shell ${state.tab}"><div class="app">${body}${rail(state.tab)}${tabbar(state.tab)}${sheetHtml(snapshot)}</div></div>`;
  restoreScroll(saved);
  bindSwipe(root, {
    currentTab: () => state.tab,
    setTab,
    haptics: () => state.settings.haptics,
    haptic: () => hapticCheck(state.settings.haptics),
  });
}

function refreshSetButtons(exercise: string, rounds: number, date: string): void {
  const checked = readCheckedSets(date, exercise, rounds);
  root.querySelectorAll<HTMLButtonElement>(`[data-action="toggle-set"][data-exercise="${CSS.escape(exercise)}"]`).forEach((button) => {
    const index = Number(button.dataset.index);
    const on = checked[index] === true;
    button.classList.toggle("on", on);
    button.setAttribute("aria-label", `Set ${index + 1} of ${rounds}${on ? ", done" : ""}`);
  });
}

async function refresh(): Promise<void> {
  const outcome = await loadSnapshot();
  switch (outcome.kind) {
    case "ok":
      state.authRequired = false;
      state.error = null;
      state.fromCache = outcome.fromCache;
      state.snapshot = outcome.result.snapshot;
      state.issues = outcome.result.issues.map((item) => `${item.path}: ${item.message}`);
      if (!state.snapshot) {
        state.error = outcome.result.issues[0]?.message ?? "Snapshot could not be read";
      }
      break;
    case "auth":
      state.authRequired = true;
      break;
    case "offline":
      state.authRequired = false;
      state.fromCache = true;
      state.snapshot = outcome.result?.snapshot ?? null;
      state.issues = outcome.result?.issues.map((item) => `${item.path}: ${item.message}`) ?? [];
      state.error = state.snapshot ? null : "No cached snapshot is available offline.";
      break;
    case "error":
      state.authRequired = false;
      state.error = outcome.message;
      break;
    default: {
      const exhaustive: never = outcome;
      throw new Error(`Unhandled load outcome: ${exhaustive}`);
    }
  }
  if (!state.bootstrapped) {
    state.tab = tabFromHash() ?? defaultOpenTab();
    state.bootstrapped = true;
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
      if (tab && isTab(tab)) setTab(tab);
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
      if ((event.target as HTMLElement).closest("[data-action='toggle-set']")) break;
      const name = target.dataset.exercise;
      const rounds = Number(target.dataset.rounds);
      const group = target.dataset.group ?? "";
      if (!name || !Number.isInteger(rounds)) break;
      state.selection.exercise = name;
      persistSelection();
      if (isWide()) render();
      else {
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
      if ((event.target as HTMLElement).closest("[data-action='toggle-check']")) break;
      const date = target.dataset.date;
      const start = target.dataset.start;
      const label = target.dataset.label;
      if (!date || !start || !label) break;
      const key = `${date}:${start}:${label}`;
      state.expandedSchedule = state.expandedSchedule === key ? null : key;
      render();
      break;
    }
    case "close-sheet":
      state.sheet = null;
      render();
      break;
    case "toggle-set": {
      event.stopPropagation();
      const snapshot = state.snapshot;
      const exercise = target.dataset.exercise;
      const rounds = Number(target.dataset.rounds);
      const index = Number(target.dataset.index);
      if (!snapshot || !exercise || !Number.isInteger(rounds) || !Number.isInteger(index)) break;
      toggleCheckedSet(snapshot.today.date, exercise, rounds, index);
      hapticCheck(state.settings.haptics);
      refreshSetButtons(exercise, rounds, snapshot.today.date);
      break;
    }
    case "check-next-set": {
      const snapshot = state.snapshot;
      const exercise = target.dataset.exercise;
      const rounds = Number(target.dataset.rounds);
      if (!snapshot || !exercise || !Number.isInteger(rounds)) break;
      const checked = readCheckedSets(snapshot.today.date, exercise, rounds);
      const index = checked.findIndex((on) => !on);
      if (index >= 0) toggleCheckedSet(snapshot.today.date, exercise, rounds, index);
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
  state.txQuery = target.value;
  const snapshot = state.snapshot;
  if (!snapshot) return;
  const saved = target.selectionStart;
  render();
  const next = root.querySelector<HTMLInputElement>("[data-action='tx-search']");
  if (next) {
    next.focus();
    if (saved !== null) next.setSelectionRange(saved, saved);
  }
});

window.addEventListener("hashchange", () => {
  const tab = tabFromHash();
  if (tab) {
    persistCurrentScrolls();
    state.tab = tab;
    render();
  }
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

void refresh();
setInterval(() => {
  if (state.snapshot && (state.tab === "today" || state.tab === "schedule")) render();
}, 30_000);

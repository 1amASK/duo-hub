import "./styles.css";
import {
  accountTitle,
  clampPercent,
  escapeHtml,
  formatAccountBalance,
  formatMoney,
  formatRecurringAmount,
} from "./format";
import { ICONS } from "./icons";
import { isStandaloneDisplay, loadSnapshot } from "./load";
import { readCheckedSets, toggleCheckedSet } from "./sets";
import { applyThemePreference, readThemePreference, writeThemePreference } from "./theme";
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
  { id: "chat", label: "Chat" },
];

interface AppState {
  tab: TabId;
  theme: ThemePreference;
  snapshot: Snapshot | null;
  issues: string[];
  fromCache: boolean;
  authRequired: boolean;
  error: string | null;
}

const state: AppState = {
  tab: tabFromHash(),
  theme: readThemePreference(),
  snapshot: null,
  issues: [],
  fromCache: false,
  authRequired: false,
  error: null,
};

const rootElement = document.querySelector<HTMLDivElement>("#app");
if (!rootElement) throw new Error("Missing #app");
const root = rootElement;

applyThemePreference(state.theme);

function tabFromHash(): TabId {
  const hash = location.hash.replace(/^#\/?/, "");
  switch (hash) {
    case "workouts":
    case "schedule":
    case "money":
    case "chat":
    case "today":
      return hash;
    default:
      return "today";
  }
}

function setTab(tab: TabId): void {
  state.tab = tab;
  const next = `#/${tab}`;
  if (location.hash !== next) history.replaceState(null, "", next);
  render();
}

function ring(pct: number, top: string, sub: string, size: number, stroke: number): string {
  const radius = (size - stroke) / 2;
  const circ = 2 * Math.PI * radius;
  const dash = circ * (clampPercent(pct) / 100);
  return `<div class="ring" style="width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
      <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="var(--ring-track)" stroke-width="${stroke}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="var(--tint)" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}"/>
    </svg>
    <div class="c"><b>${escapeHtml(top)}</b><span>${escapeHtml(sub)}</span></div>
  </div>`;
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

function chipsHtml(workout: Workout, extras: boolean): string {
  const chips = [...workout.chips];
  if (extras && workout.warmup) chips.push({ label: "Warm-up", value: workout.warmup });
  if (extras && workout.cooldown) chips.push({ label: "Cool-down", value: workout.cooldown });
  return `<div class="chips">${chips
    .map((chip) => `<span class="chip">${escapeHtml(chip.label)}: <b>${escapeHtml(chip.value)}</b></span>`)
    .join("")}</div>`;
}

function workoutHero(snapshot: Snapshot, compactChips: boolean): string {
  const workout = snapshot.today.workout;
  const chips = compactChips
    ? workout.chips.map((chip) =>
        chip.label === "Rounds" ? { ...chip, value: chip.value.replace(" per superset", "") } : chip,
      )
    : workout.chips;
  return `<div class="hero"><div class="grow">
    <div class="kicker">Workout · ${escapeHtml(workout.window)}</div>
    <h2>${escapeHtml(workout.name)}</h2>
    <div class="s">${escapeHtml(workout.focus)}</div>
    <div class="chips">${chips
      .map((chip) => `<span class="chip">${escapeHtml(chip.label)}: <b>${escapeHtml(chip.value)}</b></span>`)
      .join("")}</div>
  </div><button class="btn" data-action="start" type="button">Start</button></div>`;
}

function paceCard(snapshot: Snapshot, compact: boolean): string {
  const money = snapshot.money;
  const pct = money.target > 0 ? (money.spent / money.target) * 100 : 0;
  const month = formatMonthTitle(money.month).split(" ")[0];
  const projected = formatMoney(Math.round(money.projected));
  const statusClass = money.paceStatus === "on_track" ? "" : money.paceStatus;
  const label = money.paceLabel ?? paceFallback(money.paceStatus);
  return `<div class="pace">${ring(pct, formatMoney(money.spent), "spent", compact ? 66 : 70, compact ? 8 : 9)}
    <div class="grow">
      <div class="kicker" style="color:var(--label2)">Budget pace · ${escapeHtml(month)}</div>
      <h3>Projected about ${escapeHtml(projected)}</h3>
      <div class="s">${escapeHtml(money.paceDetail ?? `Target ${formatMoney(money.target)}`)}</div>
      <div class="status ${statusClass}"><span class="dot"></span>${escapeHtml(label)}</div>
    </div></div>`;
}

function paceFallback(status: Snapshot["money"]["paceStatus"]): string {
  switch (status) {
    case "on_track":
      return "On track";
    case "watch":
      return "Watch pace";
    case "over":
      return "Over cap";
    default: {
      const exhaustive: never = status;
      return exhaustive;
    }
  }
}

function scheduleRow(block: ClassifiedBlock): string {
  const badge =
    block.phase === "next"
      ? '<span class="badge">NEXT</span>'
      : block.phase === "current"
        ? '<span class="badge">NOW</span>'
        : "";
  const phaseClass = block.phase === "upcoming" ? "" : block.phase;
  return `<div class="li ${phaseClass}"><div class="t">${escapeHtml(block.timeLabel)}</div><div class="grow"><div class="n">${escapeHtml(block.label)}${badge}</div></div></div>`;
}

function todaySchedule(snapshot: Snapshot, twoCol: boolean): string {
  const clock = zonedClock();
  const day = snapshot.schedule.days.find((item) => item.date === snapshot.today.date) ?? snapshot.schedule.days[0];
  const blocks = classifyDayBlocks(day?.blocks ?? [], day?.date ?? snapshot.today.date, clock);
  if (!twoCol) {
    return `<div class="group today-sched-list">${blocks.map(scheduleRow).join("")}</div>`;
  }
  const mid = Math.ceil(blocks.length / 2);
  return `<div class="today-sched"><div class="group">${blocks.slice(0, mid).map(scheduleRow).join("")}</div><div class="group">${blocks.slice(mid).map(scheduleRow).join("")}</div></div>`;
}

function todayPane(snapshot: Snapshot, inner: boolean): string {
  const dateLine = `${formatLongDate(snapshot.today.date)} · ${snapshot.today.dayType}`;
  return `${staleBanner(snapshot)}
    <div class="large"><div class="date">${escapeHtml(dateLine)}</div><h1>Today</h1><div class="meta">${updatedMeta(snapshot, snapshot.today.note)}</div></div>
    ${workoutHero(snapshot, inner)}
    ${paceCard(snapshot, !inner)}
    <div class="hdr"><span>Schedule</span><button class="text-btn r" data-action="week" type="button">Week</button></div>
    ${todaySchedule(snapshot, !inner)}`;
}

function exerciseRow(snapshot: Snapshot, exercise: Workout["supersets"][number]["exercises"][number], rounds: number): string {
  const checked = readCheckedSets(snapshot.today.date, exercise.name, rounds);
  const pic = exercise.image
    ? `<div class="pic"><img src="/${escapeHtml(exercise.image.replace(/^\//, ""))}" alt=""></div>`
    : `<div class="pic none">No picture<br>in library</div>`;
  const lines = exercise.lines.map((line) => `<div class="exm">${escapeHtml(line)}</div>`).join("");
  const alt = exercise.alt ? `<div class="alt">or ${escapeHtml(exercise.alt)}</div>` : "";
  const sets = checked
    .map(
      (on, index) =>
        `<button type="button" class="${on ? "on" : ""}" data-action="toggle-set" data-exercise="${escapeHtml(exercise.name)}" data-rounds="${rounds}" data-index="${index}" aria-label="Set ${index + 1} of ${rounds}${on ? ", done" : ""}"></button>`,
    )
    .join("");
  return `<div class="ex">${pic}<div><div class="exn">${escapeHtml(exercise.name)}</div>${lines}${alt}</div><div class="sets">${sets}</div></div>`;
}

function workoutPane(snapshot: Snapshot): string {
  const workout = snapshot.today.workout;
  const groups = workout.supersets
    .map((superset) => {
      const rows = superset.exercises.map((exercise) => exerciseRow(snapshot, exercise, superset.rounds)).join("");
      return `<div class="ghdr"><h2>${escapeHtml(superset.title)}</h2><span>Rounds: ${superset.rounds} · Rest: ${superset.restSec} sec</span></div>
        <div class="group">${rows}</div>`;
    })
    .join("");
  return `${staleBanner(snapshot)}
    <div class="large"><div class="date">${escapeHtml(snapshot.today.dayType)} workout · ${escapeHtml(workout.window)}</div><h1>${escapeHtml(workout.name)}</h1><div class="meta">${updatedMeta(snapshot, workout.sourceNote)}</div></div>
    ${chipsHtml(workout, true)}
    ${groups}`;
}

function moneySummary(snapshot: Snapshot): string {
  const money = snapshot.money;
  const spentPct = money.target > 0 ? (money.spent / money.target) * 100 : 0;
  const scale = Math.max(money.cap, money.target, 1);
  const projWidth = clampPercent((money.projected / scale) * 100);
  const spentWidth = clampPercent((money.spent / scale) * 100);
  const targetLeft = clampPercent((money.target / scale) * 100);
  const capLeft = clampPercent((money.cap / scale) * 100);
  const day = money.dayOfMonth ?? zonedClock().date.slice(-2);
  const days = money.daysInMonth ?? 31;
  const stamp = money.updatedAt ? formatMoneyUpdated(money.updatedAt) : formatUpdatedStamp(snapshot.generatedAt);
  const recurringTotal = money.recurringMonthly ?? money.projected;
  const lines = money.lines
    .map(
      (line) =>
        `<div class="bl"><div class="bltop"><span class="nm">${escapeHtml(line.name)}</span><span class="v"><b>${escapeHtml(formatMoney(line.spent))}</b> / ${escapeHtml(formatMoney(line.budget))}</span></div></div>`,
    )
    .join("");
  const totalBudget = money.lines.reduce((sum, line) => sum + line.budget, 0) || money.target;
  const accounts = money.accounts
    .map((account) => {
      const title = accountTitle(account.label, account.last4, account.asOf);
      const small = account.asOf ? ` <small>· ${escapeHtml(account.asOf)}</small>` : "";
      const name = `${escapeHtml(account.label)}${account.last4 ? ` ··${escapeHtml(account.last4)}` : ""}${small}`;
      return `<div class="ac"><span class="nm" title="${escapeHtml(title)}">${name}</span><span class="v">${escapeHtml(formatAccountBalance(account.balance))}</span></div>`;
    })
    .join("");
  const recurring = money.recurring
    .map(
      (bill) =>
        `<span>${escapeHtml(bill.name)} <b>${escapeHtml(formatRecurringAmount(bill.amount, bill.cadence, bill.approx))}</b></span>`,
    )
    .join("");
  const statusClass = money.paceStatus === "on_track" ? "" : money.paceStatus;
  return `${staleBanner(snapshot)}
    <div class="large"><div class="date">${escapeHtml(formatMonthTitle(money.month))} · Day ${escapeHtml(String(day))} of ${escapeHtml(String(days))}</div><h1>Money</h1><div class="meta"><span class="dot ${staleLevel(snapshot.generatedAt) === "fresh" ? "" : staleLevel(snapshot.generatedAt)}"></span>${escapeHtml(stamp)}</div></div>
    <div class="mhero">${ring(spentPct, formatMoney(money.spent), "spent", 58, 8)}
      <div class="grow">
        <div class="kicker" style="color:var(--label2)">Spent vs budget</div>
        <div class="amt">${escapeHtml(formatMoney(money.spent))} <small>of ${escapeHtml(formatMoney(money.target))}</small></div>
        <div class="mbar">
          <div class="proj" style="width:${projWidth}%"></div>
          <div class="spent" style="width:${spentWidth}%"></div>
          <div class="mk" style="left:${targetLeft}%"></div>
          <div class="mk cap" style="left:${Math.min(capLeft, 99.6)}%"></div>
        </div>
        <div class="legend">
          <span><i style="background:color-mix(in srgb, var(--tint) 45%, transparent)"></i>Projected about ${escapeHtml(formatMoney(Math.round(money.projected)))}</span>
          <span><i style="background:var(--label);border-radius:1px;width:2px"></i>Target ${escapeHtml(formatMoney(money.target))}</span>
          <span><i style="background:var(--red);border-radius:1px;width:2px"></i>Cap ${escapeHtml(formatMoney(money.cap))}</span>
        </div>
        <div class="status ${statusClass}"><span class="dot"></span>${escapeHtml(money.paceStatus === "on_track" ? "On track" : paceFallback(money.paceStatus))}</div>
      </div>
    </div>
    <div class="hdr"><span>Recurring bills</span><span>About ${escapeHtml(formatMoney(Math.round(recurringTotal)))} / mo</span></div>
    <div class="group rec">${recurring}</div>
    <div class="cols2">
      <div><div class="hdr"><span>Budget lines</span></div><div class="group">${lines}<div class="bl total"><div class="bltop"><span>Total</span><span class="v"><b>${escapeHtml(formatMoney(money.spent))}</b> / ${escapeHtml(formatMoney(totalBudget))}</span></div></div></div></div>
      <div><div class="hdr"><span>Accounts</span></div><div class="group">${accounts}</div></div>
    </div>`;
}

function moneyPane(snapshot: Snapshot): string {
  return moneySummary(snapshot);
}

function moneyWideLeft(snapshot: Snapshot): string {
  const money = snapshot.money;
  const lines = money.lines
    .map(
      (line) =>
        `<div class="bl"><div class="bltop"><span class="nm">${escapeHtml(line.name)}</span><span class="v"><b>${escapeHtml(formatMoney(line.spent))}</b> / ${escapeHtml(formatMoney(line.budget))}</span></div></div>`,
    )
    .join("");
  const totalBudget = money.lines.reduce((sum, line) => sum + line.budget, 0) || money.target;
  const summary = moneySummary(snapshot).replace(/<div class="cols2">[\s\S]*$/, "");
  return `${summary}<div class="hdr"><span>Budget lines</span></div><div class="group">${lines}<div class="bl total"><div class="bltop"><span>Total</span><span class="v"><b>${escapeHtml(formatMoney(money.spent))}</b> / ${escapeHtml(formatMoney(totalBudget))}</span></div></div></div>`;
}

function moneyWideRight(snapshot: Snapshot): string {
  const accounts = snapshot.money.accounts
    .map((account) => {
      const title = accountTitle(account.label, account.last4, account.asOf);
      const small = account.asOf ? ` <small>· ${escapeHtml(account.asOf)}</small>` : "";
      const name = `${escapeHtml(account.label)}${account.last4 ? ` ··${escapeHtml(account.last4)}` : ""}${small}`;
      return `<div class="ac"><span class="nm" title="${escapeHtml(title)}">${name}</span><span class="v">${escapeHtml(formatAccountBalance(account.balance))}</span></div>`;
    })
    .join("");
  return `<div class="large"><div class="date">${escapeHtml(formatMonthTitle(snapshot.money.month))}</div><h1>Accounts</h1><div class="meta">${updatedMeta(snapshot)}</div></div>
    <div class="group">${accounts}</div>`;
}

function schedulePane(snapshot: Snapshot): string {
  const clock = zonedClock();
  const start = snapshot.today.date;
  const days = snapshot.schedule.days
    .filter((day) => day.date >= start)
    .slice(0, 7);
  const body = days
    .map((day) => {
      const blocks = classifyDayBlocks(day.blocks, day.date, clock);
      return `<div class="dayblock"><h2>${escapeHtml(formatLongDate(day.date))}</h2><div class="group">${blocks.map(scheduleRow).join("")}</div></div>`;
    })
    .join("");
  return `${staleBanner(snapshot)}
    <div class="large"><div class="date">Today and the next 6 days</div><h1>Schedule</h1><div class="meta">${updatedMeta(snapshot)}</div></div>
    ${body || '<div class="empty-card"><p>No schedule days in this snapshot.</p></div>'}`;
}

function chatPane(snapshot: Snapshot): string {
  const url = snapshot.config.chatUrl.trim();
  const open = url
    ? `<a class="btn" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Open chat</a>`
    : `<p>No chat link is set in the snapshot.</p>`;
  return `${staleBanner(snapshot)}
    <div class="large"><div class="date">Duo Hub</div><h1>Chat</h1><div class="meta">${updatedMeta(snapshot)}</div></div>
    <div class="chat-card">
      <p>Chat opens the link stored in the snapshot. Phase 1 does not invent a deep link.</p>
      ${open}
    </div>
    <div class="hdr"><span>Appearance</span></div>
    <div class="group" style="padding:12px">
      <div class="seg" role="group" aria-label="Appearance">
        ${(["system", "light", "dark"] as ThemePreference[])
          .map(
            (value) =>
              `<button type="button" class="${state.theme === value ? "on" : ""}" data-action="theme" data-theme="${value}">${value === "system" ? "System" : value === "light" ? "Light" : "Dark"}</button>`,
          )
          .join("")}
      </div>
    </div>`;
}

function tabbar(on: TabId): string {
  return `<nav class="tabbar" aria-label="Main">${TABS.map(
    (tab) =>
      `<button class="tab ${tab.id === on ? "on" : ""}" data-action="tab" data-tab="${tab.id}" type="button">${ICONS[tab.id]}<span>${tab.label}</span></button>`,
  ).join("")}</nav>`;
}

function rail(on: TabId): string {
  return `<div class="railwrap"><nav class="rail" aria-label="Main"><div class="brand">Hub</div>${TABS.map(
    (tab) =>
      `<button class="ri ${tab.id === on ? "on" : ""} ${tab.id === "chat" ? "chat" : ""}" data-action="tab" data-tab="${tab.id}" type="button">${ICONS[tab.id]}<span>${tab.label}</span></button>`,
  ).join("")}</nav></div>`;
}

function widePanes(snapshot: Snapshot): string {
  switch (state.tab) {
    case "today":
      return `<div class="panes wide-only-split"><div class="pane left">${todayPane(snapshot, true)}</div><div class="pane right">${workoutPane(snapshot)}</div></div>`;
    case "workouts":
      return `<div class="panes wide-only-split"><div class="pane left">${todayPane(snapshot, true)}</div><div class="pane right">${workoutPane(snapshot)}</div></div>`;
    case "schedule":
      return `<div class="panes"><div class="pane left">${schedulePane(snapshot)}</div><div class="pane right">${todayPane(snapshot, true)}</div></div>`;
    case "money":
      return `<div class="panes wide-only-split"><div class="pane left">${moneyWideLeft(snapshot)}</div><div class="pane right">${moneyWideRight(snapshot)}</div></div>`;
    case "chat":
      return `<div class="panes"><div class="pane left">${chatPane(snapshot)}</div><div class="pane right">${todayPane(snapshot, true)}</div></div>`;
    default: {
      const exhaustive: never = state.tab;
      return exhaustive;
    }
  }
}

function narrowContent(snapshot: Snapshot): string {
  switch (state.tab) {
    case "today":
      return todayPane(snapshot, false);
    case "workouts":
      return workoutPane(snapshot);
    case "schedule":
      return schedulePane(snapshot);
    case "money":
      return moneyPane(snapshot);
    case "chat":
      return chatPane(snapshot);
    default: {
      const exhaustive: never = state.tab;
      return exhaustive;
    }
  }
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

function render(): void {
  applyThemePreference(state.theme);
  document.body.classList.toggle("money", state.tab === "money");
  if (state.authRequired) {
    root.innerHTML = authScreen();
    return;
  }
  if (!state.snapshot) {
    root.innerHTML = errorScreen(state.error ?? "Loading Duo Hub…");
    return;
  }
  const snapshot = state.snapshot;
  const wide = window.matchMedia("(min-width: 700px)").matches;
  if (wide) {
    root.innerHTML = `<div class="shell"><div class="app">${rail(state.tab)}${widePanes(snapshot)}</div></div>`;
    return;
  }
  root.innerHTML = `<div class="shell ${state.tab}"><div class="app"><div class="content">${narrowContent(snapshot)}</div>${tabbar(state.tab)}</div></div>`;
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
  render();
}

root.addEventListener("click", (event) => {
  const target = (event.target as HTMLElement).closest<HTMLElement>("[data-action]");
  if (!target) return;
  const action = target.dataset.action;
  switch (action) {
    case "tab": {
      const tab = target.dataset.tab;
      if (tab === "today" || tab === "workouts" || tab === "schedule" || tab === "money" || tab === "chat") {
        setTab(tab);
      }
      break;
    }
    case "start":
      setTab("workouts");
      break;
    case "week":
      setTab("schedule");
      break;
    case "theme": {
      const theme = target.dataset.theme;
      if (theme === "system" || theme === "light" || theme === "dark") {
        state.theme = theme;
        writeThemePreference(theme);
        render();
      }
      break;
    }
    case "toggle-set": {
      const snapshot = state.snapshot;
      const exercise = target.dataset.exercise;
      const rounds = Number(target.dataset.rounds);
      const index = Number(target.dataset.index);
      if (!snapshot || !exercise || !Number.isInteger(rounds) || !Number.isInteger(index)) break;
      toggleCheckedSet(snapshot.today.date, exercise, rounds, index);
      render();
      break;
    }
    case "reload":
      void refresh();
      break;
    default:
      break;
  }
});

window.addEventListener("hashchange", () => {
  state.tab = tabFromHash();
  render();
});

window.matchMedia("(min-width: 700px)").addEventListener("change", () => render());
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  if (state.theme === "system") render();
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

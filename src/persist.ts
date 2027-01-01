import type { MoneyView, TabId } from "./types";

const SELECTION_KEY = "duo-hub-selection";
const SCROLL_KEY = "duo-hub-pane-scroll";

export type SettingsCategory = "appearance" | "haptics" | "text" | "tab" | "freshness" | "grok" | "signout";

export type TodayCard = "weather" | "budget" | "glance" | "reminders" | "coursera" | "alerts";

export interface HubSelection {
  exercise: string | null;
  scheduleDate: string | null;
  scheduleStart: string | null;
  scheduleLabel: string | null;
  settingsCategory: SettingsCategory;
  moneyView: MoneyView;
  todayCard: TodayCard;
}

const DEFAULT_SELECTION: HubSelection = {
  exercise: null,
  scheduleDate: null,
  scheduleStart: null,
  scheduleLabel: null,
  settingsCategory: "appearance",
  moneyView: "overview",
  todayCard: "weather",
};

function isTodayCard(value: unknown): value is TodayCard {
  return value === "weather" || value === "budget" || value === "glance" || value === "reminders" || value === "coursera" || value === "alerts";
}

function isMoneyView(value: unknown): value is MoneyView {
  return value === "overview" || value === "transactions" || value === "upcoming" || value === "accounts";
}

function isSettingsCategory(value: unknown): value is SettingsCategory {
  return (
    value === "appearance" ||
    value === "haptics" ||
    value === "text" ||
    value === "tab" ||
    value === "freshness" ||
    value === "grok" ||
    value === "signout"
  );
}

export function readSelection(): HubSelection {
  try {
    const raw = localStorage.getItem(SELECTION_KEY);
    if (!raw) return { ...DEFAULT_SELECTION };
    const parsed = JSON.parse(raw) as Partial<HubSelection>;
    return {
      exercise: typeof parsed.exercise === "string" ? parsed.exercise : null,
      scheduleDate: typeof parsed.scheduleDate === "string" ? parsed.scheduleDate : null,
      scheduleStart: typeof parsed.scheduleStart === "string" ? parsed.scheduleStart : null,
      scheduleLabel: typeof parsed.scheduleLabel === "string" ? parsed.scheduleLabel : null,
      settingsCategory: isSettingsCategory(parsed.settingsCategory) ? parsed.settingsCategory : "appearance",
      moneyView: isMoneyView(parsed.moneyView) ? parsed.moneyView : "overview",
      todayCard: isTodayCard(parsed.todayCard) ? parsed.todayCard : "weather",
    };
  } catch {
    return { ...DEFAULT_SELECTION };
  }
}

export function writeSelection(selection: HubSelection): void {
  localStorage.setItem(SELECTION_KEY, JSON.stringify(selection));
}

export function scrollKey(tab: TabId, pane: string): string {
  return `${tab}:${pane}`;
}

export function readPaneScrolls(): Record<string, number> {
  try {
    const raw = localStorage.getItem(SCROLL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const next: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value)) next[key] = value;
    }
    return next;
  } catch {
    return {};
  }
}

export function writePaneScrolls(scrolls: Record<string, number>): void {
  localStorage.setItem(SCROLL_KEY, JSON.stringify(scrolls));
}

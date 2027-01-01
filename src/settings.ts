import type { DefaultTab, TabId, TextSize, ThemePreference } from "./types";

const KEY = "duo-hub-settings";

export interface HubSettings {
  theme: ThemePreference;
  haptics: boolean;
  textSize: TextSize;
  defaultTab: DefaultTab;
  highContrast: boolean;
  timerSound: boolean;
}

const DEFAULTS: HubSettings = {
  theme: "system",
  haptics: true,
  textSize: "default",
  defaultTab: "automatic",
  highContrast: false,
  timerSound: true,
};

function isTab(value: unknown): value is TabId {
  return value === "today" || value === "workouts" || value === "schedule" || value === "reminders" || value === "money" || value === "settings";
}

export function readSettings(): HubSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      const theme = localStorage.getItem("duo-hub-theme");
      return {
        ...DEFAULTS,
        theme: theme === "light" || theme === "dark" || theme === "system" ? theme : "system",
      };
    }
    const parsed = JSON.parse(raw) as Partial<HubSettings>;
    return {
      theme: parsed.theme === "light" || parsed.theme === "dark" || parsed.theme === "system" ? parsed.theme : "system",
      haptics: parsed.haptics !== false,
      textSize: parsed.textSize === "large" || parsed.textSize === "xlarge" ? parsed.textSize : "default",
      defaultTab: parsed.defaultTab === "automatic" || isTab(parsed.defaultTab) ? parsed.defaultTab : "automatic",
      highContrast: parsed.highContrast === true,
      timerSound: parsed.timerSound !== false,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function writeSettings(settings: HubSettings): void {
  localStorage.setItem(KEY, JSON.stringify(settings));
  localStorage.setItem("duo-hub-theme", settings.theme);
}

export function applyTextSize(size: TextSize): void {
  document.documentElement.dataset.textSize = size;
}

export function applyHighContrast(enabled: boolean): void {
  document.documentElement.dataset.contrast = enabled ? "high" : "default";
}

export function hapticCheck(enabled: boolean): void {
  if (!enabled) return;
  if (typeof navigator.vibrate === "function") navigator.vibrate(12);
}

import type { ThemePreference } from "./types";

const STORAGE_KEY = "duo-hub-theme";

export function readThemePreference(): ThemePreference {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === "light" || stored === "dark" || stored === "system") return stored;
  return "system";
}

export function writeThemePreference(preference: ThemePreference): void {
  localStorage.setItem(STORAGE_KEY, preference);
}

export function applyThemePreference(preference: ThemePreference): void {
  const root = document.documentElement;
  root.classList.remove("light", "dark");
  switch (preference) {
    case "light":
      root.classList.add("light");
      root.style.colorScheme = "light";
      break;
    case "dark":
      root.classList.add("dark");
      root.style.colorScheme = "dark";
      break;
    case "system":
      root.style.colorScheme = "light dark";
      break;
    default: {
      const exhaustive: never = preference;
      throw new Error(`Unhandled theme: ${exhaustive}`);
    }
  }
}

export function resolvedTheme(preference: ThemePreference): "light" | "dark" {
  if (preference === "light" || preference === "dark") return preference;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

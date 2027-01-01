export const WEATHER_URL = "https://api.open-meteo.com/v1/forecast?latitude=34.2367&longitude=-116.0542&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,weather_code&temperature_unit=fahrenheit&timezone=America%2FLos_Angeles";
export const WEATHER_CACHE_MS = 15 * 60 * 1000;
const CACHE_KEY = "duo-hub-live-weather-v1";

export interface LiveWeather {
  temperature: number;
  code: number;
  high: number;
  low: number;
  date: string;
  fetchedAt: number;
}

export function pacificWeatherDate(now: number | Date = Date.now()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(now));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return get("year") + "-" + get("month") + "-" + get("day");
}

export function weatherCondition(code: number): { text: string; icon: string } {
  if (code === 0) return { text: "Clear", icon: "☀" };
  if (code === 1) return { text: "Mostly clear", icon: "🌤" };
  if (code === 2) return { text: "Partly cloudy", icon: "⛅" };
  if (code === 3) return { text: "Cloudy", icon: "☁" };
  if (code === 45 || code === 48) return { text: "Fog", icon: "🌫" };
  if (code >= 51 && code <= 55) return { text: "Drizzle", icon: "🌦" };
  if (code === 56 || code === 57) return { text: "Freezing drizzle", icon: "🌧" };
  if (code === 61) return { text: "Light rain", icon: "🌦" };
  if (code === 63) return { text: "Rain", icon: "🌧" };
  if (code === 65) return { text: "Heavy rain", icon: "🌧" };
  if (code === 66 || code === 67) return { text: "Freezing rain", icon: "🌧" };
  if (code >= 71 && code <= 77) return { text: "Snow", icon: "❄" };
  if (code >= 80 && code <= 82) return { text: "Rain showers", icon: "🌦" };
  if (code === 85 || code === 86) return { text: "Snow showers", icon: "❄" };
  if (code >= 95 && code <= 99) return { text: "Thunderstorms", icon: "⛈" };
  return { text: "Current conditions", icon: "🌤" };
}

const obj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export async function fetchLiveWeather(timeoutMs = 8000): Promise<LiveWeather> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(WEATHER_URL, { credentials: "omit", signal: controller.signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("weather unavailable");
    const data: unknown = await res.json();
    if (!obj(data) || !obj(data.current) || !obj(data.daily)) throw new Error("invalid weather");
    const c = data.current, d = data.daily;
    const first = (v: unknown): unknown => Array.isArray(v) ? v[0] : undefined;
    const high = first(d.temperature_2m_max), low = first(d.temperature_2m_min), day = first(d.time);
    if (!finite(c.temperature_2m) || !finite(c.weather_code) || !finite(high) || !finite(low)) throw new Error("invalid weather");
    const fetchedAt = Date.now();
    const today = pacificWeatherDate(fetchedAt);
    if (typeof day === "string" && day !== today) throw new Error("outdated weather");
    return { temperature: c.temperature_2m, code: c.weather_code, high, low, date: today, fetchedAt };
  } finally {
    clearTimeout(timer);
  }
}

export function weatherCacheValid(value: LiveWeather | null, now = Date.now()): value is LiveWeather {
  if (!value) return false;
  return finite(value.fetchedAt) && finite(value.temperature) && finite(value.code) && finite(value.high) && finite(value.low)
    && now >= value.fetchedAt && now - value.fetchedAt < WEATHER_CACHE_MS
    && value.date === pacificWeatherDate(now);
}

function readCache(): LiveWeather | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as LiveWeather;
    return weatherCacheValid(value) ? value : null;
  } catch {
    return null;
  }
}

let current: LiveWeather | null = null;
let unavailable = false;
let pending: Promise<void> | null = null;
let listener: (() => void) | null = null;

export function setWeatherListener(next: () => void): void {
  listener = next;
}

export function currentWeather(): LiveWeather | null {
  if (unavailable || (typeof navigator !== "undefined" && navigator.onLine === false)) return null;
  return weatherCacheValid(current) ? current : null;
}

export function weatherOffline(): void {
  unavailable = true;
  listener?.();
}

export function refreshWeather(): Promise<void> {
  if (pending) return pending;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    weatherOffline();
    return Promise.resolve();
  }
  const cached = readCache() ?? (weatherCacheValid(current) ? current : null);
  if (cached) {
    const changed = current !== cached && JSON.stringify(current) !== JSON.stringify(cached) || unavailable;
    current = cached;
    unavailable = false;
    if (changed) listener?.();
    return Promise.resolve();
  }
  pending = (async () => {
    try {
      const value = await fetchLiveWeather();
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        unavailable = true;
      } else {
        current = value;
        unavailable = false;
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(value)); } catch { /* Keep memory cache. */ }
      }
    } catch {
      // Show the morning brief when live weather cannot be fetched.
      unavailable = true;
    } finally {
      pending = null;
      listener?.();
    }
  })();
  return pending;
}

export function weatherDegrees(value: number): string {
  return String(Math.round(value)) + "°";
}

export function weatherUpdatedLabel(value: LiveWeather): string {
  return "Updated " + new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit", hour12: true,
  }).format(new Date(value.fetchedAt));
}

export function fallbackWeatherSummary(summary: string | undefined): string {
  if (!summary) return "From the 7 AM brief";
  if (/from the 7 AM brief/i.test(summary)) return summary;
  return summary + " (from the 7 AM brief)";
}

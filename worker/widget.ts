// Duo Hub widget feed (GET /api/widget.json) and service-token route scoping.
// Duo Hub uses an Advanced Mode worker (dist/_worker.js), dispatched from worker/index.ts.

import { glanceBullets } from "../src/glance";
import { fetchLiveWeather, weatherCacheValid, weatherCondition, weatherDegrees, type LiveWeather } from "../src/live-weather";
import { calendarReferenceDate, selectCalendar, withCalendar } from "../src/calendar-snapshot";
import type { D1Database } from "./index";
import { readCalendarSnapshotForState } from "./calendar-snapshot";
import type { Snapshot } from "../src/types";

export interface WidgetEnv {
  DB?: D1Database;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  ALLOWED_EMAIL?: string;
  ACCESS_TEAM_DOMAIN?: string;   // optional override of ACCESS.teamDomain
  WIDGET_ACCESS_AUD?: string;    // optional override of ACCESS.widgetAud
  WIDGET_CLIENT_ID?: string;     // optional override; Client IDs only, never the secrets
  BOX_SYNC_CLIENT_ID?: string;   // optional override
}

// Deployment-specific Access identifiers are NOT stored in this repo.
// Set them as Pages environment variables (see .env.example and docs/api-and-d1.md).
// With no values configured, the widget endpoint refuses requests (fail closed).
export const ACCESS = {
  teamDomain: "https://example.cloudflareaccess.com",        // ACCESS_TEAM_DOMAIN, e.g. https://<ACCESS_TEAM_DOMAIN>
  widgetAud: "sample-widget-aud",         // WIDGET_ACCESS_AUD
  queueAud: "",          // reserved
  widgetClientId: "sample-widget-client-id.access",    // WIDGET_CLIENT_ID (service token Client ID, not the secret)
  boxSyncClientId: "sample-box-sync-client-id.access",   // BOX_SYNC_CLIENT_ID (service token Client ID, not the secret)
  ownerEmail: "",        // ALLOWED_EMAIL
};

function cfg(env: WidgetEnv) {
  return {
    teamDomain: env.ACCESS_TEAM_DOMAIN || ACCESS.teamDomain,
    widgetAud: env.WIDGET_ACCESS_AUD || ACCESS.widgetAud,
    widgetClientId: env.WIDGET_CLIENT_ID || ACCESS.widgetClientId,
    boxSyncClientId: env.BOX_SYNC_CLIENT_ID || ACCESS.boxSyncClientId,
    ownerEmail: (env.ALLOWED_EMAIL || ACCESS.ownerEmail).toLowerCase(),
  };
}

type Claims = {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nbf?: number;
  iat?: number;
  email?: string;
  sub?: string;
  common_name?: string;
};
type Jwk = JsonWebKey & { kid?: string };

export const WIDGET_PATH = "/api/widget.json";
const HOST = "duo-hub.pages.dev";
let jwks: { keys: Jwk[]; loadedAt: number; issuer: string } | null = null;

function reply(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      ...extra,
    },
  });
}

function base64url(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) throw new Error("bad encoding");
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
function decode(s: string): any {
  return JSON.parse(new TextDecoder().decode(base64url(s)));
}
function audiences(c: Claims): string[] {
  return Array.isArray(c.aud) ? c.aud : typeof c.aud === "string" ? [c.aud] : [];
}

function presentedClientIds(request: Request): { header: string | null; jwtNames: string[] } {
  const header = request.headers.get("CF-Access-Client-Id");
  const jwtNames: string[] = [];
  const tokens: string[] = [];
  const jwt = request.headers.get("Cf-Access-Jwt-Assertion");
  if (jwt) tokens.push(jwt);
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === "CF_Authorization") tokens.push(rest.join("="));
  }
  for (const token of tokens) {
    try {
      const c = decode(token.split(".")[1] ?? "") as Claims;
      if (typeof c.common_name === "string" && c.common_name) jwtNames.push(c.common_name);
    } catch {
      // Unreadable tokens are ignored here; Access at the edge rejects invalid ones.
    }
  }
  return { header, jwtNames };
}

/**
 * Defense in depth for every route. Decoding here is only used to DENY; it never grants access.
 * - The widget service token may only be used on GET /api/widget.json.
 * - The box-sync service token may only be used on /api/queue/*.
 * Call this at the top of the default fetch handler.
 */
export function denyScopedCredentialElsewhere(request: Request, env: WidgetEnv): Response | null {
  const url = new URL(request.url);
  const c = cfg(env);
  const { header, jwtNames } = presentedClientIds(request);
  const seen = (id: string) => header === id || jwtNames.includes(id);
  const isQueue = url.pathname === "/api/queue" || url.pathname.startsWith("/api/queue/");
  if (url.pathname !== WIDGET_PATH && seen(c.widgetClientId)) {
    return reply({ ok: false, error: "forbidden" }, 403);
  }
  if (!isQueue && seen(c.boxSyncClientId)) {
    return reply({ ok: false, error: "forbidden" }, 403);
  }
  return null;
}

/** Backwards-compatible name used by the design draft. */
export const denyWidgetCredentialElsewhere = denyScopedCredentialElsewhere;

async function getKey(issuer: string, kid: string): Promise<Jwk | undefined> {
  const now = Date.now();
  const fresh = jwks && jwks.issuer === issuer && now - jwks.loadedAt < 60 * 60 * 1000;
  if (fresh) {
    const found = jwks!.keys.find((k) => k.kid === kid);
    if (found) return found;
    // Allow key rotation, but limit refetches for unknown key IDs.
    if (now - jwks!.loadedAt < 60 * 1000) return undefined;
  }
  const res = await fetch(issuer + "/cdn-cgi/access/certs");
  if (!res.ok) throw new Error("certs unavailable");
  const body = (await res.json()) as { keys?: Jwk[] };
  if (!Array.isArray(body.keys)) throw new Error("bad certs");
  jwks = { keys: body.keys, loadedAt: now, issuer };
  return body.keys.find((k) => k.kid === kid);
}

async function verify(request: Request, env: WidgetEnv): Promise<boolean> {
  const c0 = cfg(env);
  const issuer = c0.teamDomain;
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token || token.length > 12000) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  try {
    const head = decode(parts[0]);
    if (head.alg !== "RS256" || typeof head.kid !== "string") return false;
    const jwk = await getKey(issuer, head.kid);
    if (!jwk || jwk.kty !== "RSA") return false;
    const key = await crypto.subtle.importKey(
      "jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"],
    );
    const ok = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5", key,
      base64url(parts[2]) as BufferSource,
      new TextEncoder().encode(parts[0] + "." + parts[1]),
    );
    if (!ok) return false;
    const c = decode(parts[1]) as Claims;
    const now = Math.floor(Date.now() / 1000);
    if (c.iss !== issuer || !audiences(c).includes(c0.widgetAud)) return false;
    if (typeof c.exp !== "number" || c.exp <= now) return false;
    if (c.nbf !== undefined && (typeof c.nbf !== "number" || c.nbf > now + 30)) return false;
    if (c.common_name) return c.common_name === c0.widgetClientId;
    return typeof c.email === "string" && c.email.toLowerCase() === c0.ownerEmail;
  } catch {
    return false;
  }
}

function pacificDate(now: Date): string {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return get("year") + "-" + get("month") + "-" + get("day");
}

const SENSITIVE = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  /https?:\/\/|www\./i,
  /\b\d{6,}\b/,
  /\b\d{3}[-.\s]\d{2,3}[-.\s]\d{4}\b/,
  /\(\d{3}\)\s*\d{3}[-.\s]?\d{4}/,
  /\b(?:\d{4}[-\s]){3}\d{4}\b/,
  /\b(account|acct|routing|card|ssn|social security|ending(?: in)?|last\s*(?:4|four))\b.{0,24}\d{3,}/i,
  /[·•*xX]{2,}\s*\d{3,}/,
  /\b(password|passcode|secret|api key|token)\b/i,
];

function safeText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const s = value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return null;
  // Drop the whole item rather than leak a partial identifier.
  if (SENSITIVE.some((re) => re.test(s))) return null;
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "") + "…";
}
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const cents = (v: number) => Math.round(v * 100) / 100;

function balance(limit: number, spent: number) {
  const d = cents(limit - spent);
  return { left: Math.max(d, 0), over: Math.max(-d, 0) };
}

const ACCOUNT_WORDS = /\b(account|acct|routing|card number|ending(?: in)?|last\s*(?:4|four))\b/i;

/** Account-number backstop: drop a bullet that shows a stored last-four value or an account-number phrase. */
function showsAccountNumber(bullet: string, snapshot: Snapshot): boolean {
  if (ACCOUNT_WORDS.test(bullet) && /\d{3,}/.test(bullet)) return true;
  const accounts = (snapshot.money as unknown as { accounts?: { last4?: unknown }[] } | undefined)?.accounts ?? [];
  for (const a of accounts) {
    const last4 = typeof a?.last4 === "string" ? a.last4 : "";
    if (/^\d{4}$/.test(last4) && new RegExp("(^|[^\\d$.,])" + last4 + "(?!\\d)").test(bullet)) return true;
  }
  return /\b\d{6,}\b/.test(bullet) || /\b(?:\d{4}[-\s]){3}\d{4}\b/.test(bullet);
}

export function toWidgetData(snapshot: Snapshot, now = new Date()) {
  const today = pacificDate(now);
  const date = snapshot.today?.date;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      typeof snapshot.generatedAt !== "string" || !Number.isFinite(Date.parse(snapshot.generatedAt))) {
    throw new Error("invalid snapshot");
  }
  const currentDay = date === today;
  const w = currentDay ? snapshot.today.weather : undefined;
  const m = snapshot.money;

  let budget = null;
  if (m && num(m.spent) && num(m.target) && num(m.cap) && m.target > 0 && m.cap > 0) {
    const projected = num(m.pace?.projected) ? m.pace!.projected : num(m.projected) ? m.projected : null;
    let pace: "on_track" | "watch" | "over" =
      m.pace?.status ?? m.paceStatus ?? "on_track";
    if (m.spent > m.cap) pace = "over";
    else if ((m.spent > m.target || (projected !== null && projected > m.target)) && pace === "on_track") {
      pace = "watch";
    }
    budget = {
      month: m.month,
      previousMonth: m.month !== today.slice(0, 7),
      spent: cents(m.spent),
      target: cents(m.target),
      cap: cents(m.cap),
      projected: projected === null ? null : cents(projected),
      pace,
      targetBalance: balance(m.target, m.spent),
      capBalance: balance(m.cap, m.spent),
    };
  }

  let bullets: string[] = [];
  if (currentDay) {
    // Exactly the bullets the Today tab renders (glanceBullets), minus any that show an account number.
    try {
      bullets = glanceBullets(snapshot)
        .map((b) => b.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim())
        .filter((b) => b && !showsAccountNumber(b, snapshot));
    } catch {
      bullets = [];
    }
  }

  return {
    version: 1,
    updatedAt: snapshot.generatedAt,
    generatedAt: snapshot.generatedAt,
    date,
    timezone: "America/Los_Angeles",
    previousDay: !currentDay,
    weather: w ? {
      summary: safeText(w.summary, 40),
      high: safeText(w.high, 8),
      low: safeText(w.low, 8),
    } : null,
    budget,
    atAGlance: bullets,
  };
}

let cachedWidgetWeather: LiveWeather | null = null;
let widgetWeatherPending: Promise<LiveWeather | null> | null = null;
let widgetWeatherFailedAt = 0;

function widgetWeather(): Promise<LiveWeather | null> {
  if (weatherCacheValid(cachedWidgetWeather)) return Promise.resolve(cachedWidgetWeather);
  if (widgetWeatherPending) return widgetWeatherPending;
  if (widgetWeatherFailedAt && Date.now() - widgetWeatherFailedAt < 60_000) return Promise.resolve(null);
  widgetWeatherPending = fetchLiveWeather(2500)
    .then((value) => {
      cachedWidgetWeather = value;
      widgetWeatherFailedAt = 0;
      return value;
    })
    .catch(() => {
      widgetWeatherFailedAt = Date.now();
      return null;
    })
    .finally(() => { widgetWeatherPending = null; });
  return widgetWeatherPending;
}

export async function handleWidget(request: Request, env: WidgetEnv): Promise<Response> {
  const url = new URL(request.url);
  if (url.hostname !== HOST || url.pathname !== WIDGET_PATH) {
    return reply({ ok: false, error: "not_found" }, 404);
  }
  const c = cfg(env);
  if (!env.ASSETS || !c.widgetAud || !c.widgetClientId ||
      !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(c.teamDomain)) {
    return reply({ ok: false, error: "widget_not_configured" }, 503);
  }
  if (!(await verify(request, env))) return reply({ ok: false, error: "forbidden" }, 403);
  if (request.method !== "GET") {
    return reply({ ok: false, error: "method_not_allowed" }, 405, { Allow: "GET" });
  }
  try {
    const res = await env.ASSETS.fetch(new Request(url.origin + "/snapshot.json"));
    if (!res.ok) return reply({ ok: false, error: "snapshot_unavailable" }, 503);
    let snapshot = (await res.json()) as Snapshot;
    const [weather, calendar] = await Promise.all([
      widgetWeather(),
      env.DB ? readCalendarSnapshotForState(env.DB) : Promise.resolve(null),
    ]);
    try {
      const selected = calendar ? selectCalendar(snapshot, calendar) : undefined;
      if (selected && selected !== snapshot.today.calendar) {
        snapshot = withCalendar(snapshot, selected, calendarReferenceDate(snapshot));
      }
    } catch {
      // Preserve the exported calendar if live calendar data cannot be applied.
    }
    const data = toWidgetData(snapshot);
    if (weather) {
      data.weather = {
        summary: safeText(weatherCondition(weather.code).text, 40),
        high: safeText(weatherDegrees(weather.high), 8),
        low: safeText(weatherDegrees(weather.low), 8),
        temperature: safeText(weatherDegrees(weather.temperature), 8),
        updatedAt: new Date(weather.fetchedAt).toISOString(),
      } as typeof data.weather;
    }
    return reply(data);
  } catch {
    return reply({ ok: false, error: "snapshot_unavailable" }, 503);
  }
}

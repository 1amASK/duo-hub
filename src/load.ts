import { parseSnapshotJson } from "./validate";
import type { ParseResult } from "./types";

export type LoadOutcome =
  | { kind: "ok"; result: ParseResult; fromCache: boolean }
  | { kind: "auth" }
  | { kind: "offline"; result: ParseResult | null; message?: string }
  | { kind: "error"; message: string };

const SNAPSHOT_URL = "/snapshot.json";
const CACHE_NAME = "duo-hub-snapshot-v1";

function looksLikeHtml(contentType: string, body: string): boolean {
  const type = contentType.toLowerCase();
  if (type.includes("text/html")) return true;
  const trimmed = body.trimStart().slice(0, 32).toLowerCase();
  return trimmed.startsWith("<!doctype") || trimmed.startsWith("<html");
}

function isAuthStatus(status: number): boolean {
  return status === 401 || status === 403 || status === 302 || status === 303 || status === 307;
}

async function readCachedSnapshot(): Promise<ParseResult | null> {
  try {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(SNAPSHOT_URL);
    if (!cached) return null;
    return parseSnapshotJson(await cached.text());
  } catch {
    return null;
  }
}

async function writeCachedSnapshot(body: string): Promise<void> {
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(
      SNAPSHOT_URL,
      new Response(body, { headers: { "Content-Type": "application/json" } }),
    );
  } catch {
    // Cache is best-effort.
  }
}

export async function loadSnapshot(): Promise<LoadOutcome> {
  try {
    const response = await fetch(SNAPSHOT_URL, {
      credentials: "include",
      redirect: "manual",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });

    if (response.type === "opaqueredirect" || isAuthStatus(response.status)) {
      return { kind: "auth" };
    }

    if (!response.ok) {
      const cached = await readCachedSnapshot();
      if (cached?.snapshot) {
        return { kind: "offline", result: cached, message: `Could not refresh right now (error ${response.status}). Showing your last saved data.` };
      }
      return { kind: "error", message: `Could not load your latest data (error ${response.status}).` };
    }

    const contentType = response.headers.get("content-type") ?? "";
    const body = await response.text();
    if (looksLikeHtml(contentType, body)) {
      return { kind: "auth" };
    }

    const result = parseSnapshotJson(body);
    if (result.snapshot) await writeCachedSnapshot(body);
    return { kind: "ok", result, fromCache: false };
  } catch {
    const cached = await readCachedSnapshot();
    if (cached?.snapshot) {
      return { kind: "offline", result: cached, message: "Offline or connection dropped. Showing your last saved data." };
    }
    if (!navigator.onLine) {
      return { kind: "offline", result: cached, message: "You are offline and no saved data is on this phone yet." };
    }
    return { kind: "auth" };
  }
}

export function isStandaloneDisplay(): boolean {
  const media = window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone = "standalone" in navigator && Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
  return media || iosStandalone;
}

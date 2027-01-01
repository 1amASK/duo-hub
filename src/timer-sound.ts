import { readSettings, type HubSettings } from "./settings";

export type ChimeKind = "chime" | "tick" | "final";
export type TimerSource = "rest" | "segment";

export const TIMER_CHIME_EVENT = "duo-hub-timer-chime";
export const MISSED_CHIME_LIMIT_MS = 60_000;

interface Note {
  frequency: number;
  offset: number;
  duration: number;
  volume: number;
}

const SOUNDS: Record<ChimeKind, Note[]> = {
  chime: [
    { frequency: 659.25, offset: 0, duration: 0.26, volume: 0.2 },
    { frequency: 880, offset: 0.16, duration: 0.28, volume: 0.2 },
  ],
  tick: [
    { frequency: 523.25, offset: 0, duration: 0.09, volume: 0.055 },
  ],
  final: [
    { frequency: 523.25, offset: 0, duration: 0.2, volume: 0.18 },
    { frequency: 659.25, offset: 0.12, duration: 0.2, volume: 0.18 },
    { frequency: 783.99, offset: 0.24, duration: 0.25, volume: 0.17 },
    { frequency: 1046.5, offset: 0.24, duration: 0.25, volume: 0.08 },
  ],
};

interface Cue {
  kind: ChimeKind;
  endedAt: number;
}

type AudioSession = { type: string };

let context: AudioContext | null = null;
let playbackSession: AudioSession | null = null;
let sessionTimer: number | null = null;
let sessionUntil = 0;
const playingNodes = new Set<OscillatorNode>();

let media: HTMLAudioElement | null = null;
let mediaUnlocked = false;
let mediaPlaying = false;
let mediaKind: ChimeKind | null = null;
let mediaGeneration = 0;
let mediaTimeout: number | null = null;
const wavCache = new Map<ChimeKind | "silent", string>();
let hooked = false;
let flushing = false;
let idleTimer: number | null = null;
let preferences: (() => HubSettings) | null = null;
const active = new Set<TimerSource>();
const pending = new Map<TimerSource, Cue>();
const syncers = new Map<TimerSource, () => void>();
const versions: Record<TimerSource, number> = { rest: 0, segment: 0 };

function settings(): HubSettings {
  try {
    return preferences ? preferences() : readSettings();
  } catch {
    return { theme: "system", haptics: true, textSize: "default", defaultTab: "automatic", highContrast: false, timerSound: true };
  }
}

export function setTimerSoundSettings(provider: () => HubSettings): void {
  preferences = provider;
}

function hidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function recent(endedAt: number): boolean {
  return Date.now() - endedAt <= MISSED_CHIME_LIMIT_MS;
}

function cancelIdle(): void {
  if (idleTimer !== null) {
    window.clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdle(): void {
  if (typeof window === "undefined" || !context) return;
  cancelIdle();
  idleTimer = window.setTimeout(() => {
    idleTimer = null;
    if (active.size > 0 || pending.size > 0 || !context) return;
    if (context.state === "running") {
      try {
        void context.suspend().catch(() => undefined);
      } catch {
        // Audio is optional; timers keep working without it.
      }
    }
  }, 800);
}

function getAudioSession(): AudioSession | null {
  try {
    if (typeof navigator === "undefined") return null;
    return (navigator as Navigator & { audioSession?: AudioSession }).audioSession ?? null;
  } catch {
    return null;
  }
}

function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent ?? "")
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function mediaAvailable(): boolean {
  return typeof window !== "undefined"
    && (typeof window.Audio === "function"
      || (typeof document !== "undefined" && typeof document.createElement === "function"));
}

/** Older iOS ignores the silent switch only for HTML media elements. */
function prefersMedia(): boolean {
  return isIOS() && !getAudioSession() && mediaAvailable();
}

function releaseSession(): void {
  if (sessionTimer !== null) {
    window.clearTimeout(sessionTimer);
    sessionTimer = null;
  }
  sessionUntil = 0;
  const session = playbackSession;
  playbackSession = null;
  if (!session) return;
  try {
    // Restore the default mixable behavior without overriding another choice.
    if (session.type === "playback") {
      try {
        session.type = "auto";
      } catch {
        session.type = "ambient";
      }
    }
  } catch {
    // Audio is optional; timers keep working without it.
  }
}

function holdSession(durationMs: number): boolean {
  const session = getAudioSession();
  if (!session) return false;
  try {
    if (session.type !== "playback") session.type = "playback";
  } catch {
    releaseSession();
    return false;
  }
  playbackSession = session;
  const until = Date.now() + durationMs;
  if (sessionTimer !== null) {
    if (until <= sessionUntil) return true;
    window.clearTimeout(sessionTimer);
  }
  sessionUntil = until;
  sessionTimer = window.setTimeout(() => {
    sessionTimer = null;
    releaseSession();
  }, durationMs);
  return true;
}

function durationOf(kind: ChimeKind): number {
  return Math.max(...SOUNDS[kind].map((note) => note.offset + note.duration));
}

function wav(kind: ChimeKind | "silent"): string {
  const cached = wavCache.get(kind);
  if (cached) return cached;
  const rate = 22050;
  const seconds = kind === "silent" ? 0.01 : durationOf(kind);
  const count = Math.ceil(seconds * rate);
  const buffer = new ArrayBuffer(44 + count * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + count * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, count * 2, true);
  if (kind !== "silent") {
    for (let i = 0; i < count; i++) {
      const time = i / rate;
      let sample = 0;
      for (const note of SOUNDS[kind]) {
        const t = time - note.offset;
        if (t < 0 || t >= note.duration) continue;
        let amplitude: number;
        if (t < 0.012) {
          amplitude = 0.0001 + (note.volume - 0.0001) * (t / 0.012);
        } else if (t < note.duration - 0.005) {
          amplitude = note.volume * Math.pow(0.0001 / note.volume, (t - 0.012) / (note.duration - 0.017));
        } else {
          amplitude = 0.0001 * ((note.duration - t) / 0.005);
        }
        sample += Math.sin(2 * Math.PI * note.frequency * t) * amplitude;
      }
      view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, sample)) * 32767), true);
    }
  }
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  const uri = "data:audio/wav;base64," + btoa(binary);
  wavCache.set(kind, uri);
  return uri;
}

function mediaElement(): HTMLAudioElement {
  if (!media) {
    const element = typeof window.Audio === "function" ? new window.Audio() : document.createElement("audio");
    element.preload = "auto";
    element.setAttribute("playsinline", "");
    media = element;
  }
  return media;
}

function clearMediaTimer(): void {
  if (mediaTimeout !== null) {
    window.clearTimeout(mediaTimeout);
    mediaTimeout = null;
  }
}

function stopMedia(): void {
  clearMediaTimer();
  mediaGeneration += 1;
  mediaPlaying = false;
  mediaKind = null;
  if (!media) return;
  try {
    media.onended = null;
    media.onerror = null;
    media.pause();
  } catch {
    // Audio is optional.
  }
}

function trackPlayFailure(result: unknown, generation: number, onFailure?: () => void): void {
  if (result && typeof (result as Promise<void>).then === "function") {
    void (result as Promise<void>).catch((error: unknown) => {
      if (generation !== mediaGeneration) return;
      const name = (error as { name?: string } | null)?.name;
      if (name !== "AbortError") mediaUnlocked = false;
      onFailure?.();
    });
  }
}

/** Prime a single reusable media element during a user tap, using silence. */
function unlockMedia(): void {
  if (mediaUnlocked || mediaPlaying || !mediaAvailable()) return;
  try {
    const element = mediaElement();
    for (const kind of ["chime", "tick", "final"] as const) wav(kind);
    mediaGeneration += 1;
    element.onended = null;
    element.onerror = null;
    element.muted = false;
    element.src = wav("silent");
    const result = element.play();
    element.pause();
    try { element.currentTime = 0; } catch { /* Some browsers cannot seek before loading. */ }
    mediaUnlocked = true;
    if (result && typeof result.catch === "function") {
      void result.catch((error: unknown) => {
        if ((error as { name?: string } | null)?.name === "NotAllowedError") mediaUnlocked = false;
      });
    }
  } catch {
    mediaUnlocked = false;
  }
}

function playMedia(kind: ChimeKind, onFailure?: () => void): boolean {
  if (!mediaAvailable()) return false;
  try {
    const element = mediaElement();
    // Keep a more important chime when two timers finish together.
    if (mediaPlaying && mediaKind && PRIORITY[mediaKind] > PRIORITY[kind]) return true;
    stopMedia();
    const generation = mediaGeneration;
    const finish = () => {
      if (generation !== mediaGeneration) return;
      clearMediaTimer();
      mediaPlaying = false;
      mediaKind = null;
      if (playingNodes.size === 0) releaseSession();
    };
    element.onended = finish;
    let failed = false;
    const fail = () => {
      if (generation !== mediaGeneration || failed) return;
      failed = true;
      finish();
      onFailure?.();
    };
    element.onerror = fail;
    element.muted = false;
    element.src = wav(kind);
    try { element.currentTime = 0; } catch { /* Some browsers cannot seek before loading. */ }
    mediaPlaying = true;
    mediaKind = kind;
    holdSession(Math.ceil(durationOf(kind) * 1000) + 1000);
    // Safety cleanup if the browser never fires an ended event.
    mediaTimeout = window.setTimeout(() => {
      if (generation !== mediaGeneration) return;
      stopMedia();
      if (playingNodes.size === 0) releaseSession();
    }, Math.ceil(durationOf(kind) * 1000) + 1000);
    const result = element.play();
    trackPlayFailure(result, generation, fail);
    return true;
  } catch {
    stopMedia();
    if (playingNodes.size === 0) releaseSession();
    return false;
  }
}

function hook(): void {
  if (hooked || typeof document === "undefined") return;
  hooked = true;
  document.addEventListener("visibilitychange", () => {
    if (playbackSession && Date.now() >= sessionUntil) releaseSession();
    if (!hidden()) syncWorkoutTimers();
  });
  if (typeof window !== "undefined") {
    window.addEventListener("pageshow", () => {
      if (playbackSession && Date.now() >= sessionUntil) releaseSession();
      if (!hidden()) syncWorkoutTimers();
    });
    window.addEventListener("pagehide", () => {
      stopMedia();
      releaseSession();
    });
  }
}

export function registerTimerSync(source: TimerSource, sync: () => void): void {
  syncers.set(source, sync);
  hook();
}

function hasWebAudio(): boolean {
  const audioWindow = window as Window & { webkitAudioContext?: typeof AudioContext };
  return Boolean(window.AudioContext ?? audioWindow.webkitAudioContext);
}

/** Must run synchronously inside a user tap so iOS allows later audio. */
export function unlockTimerAudio(): void {
  if (typeof window === "undefined") return;
  hook();
  if (settings().timerSound === false) return;
  cancelIdle();
  // Unlock Web Audio here, but switch to playback mode only when a chime actually sounds,
  // so starting a timer does not interrupt music for the whole workout.
  if (prefersMedia() || (isIOS() && !hasWebAudio())) unlockMedia();
  try {
    if (!context || context.state === "closed") {
      const audioWindow = window as Window & { webkitAudioContext?: typeof AudioContext };
      const Ctor = window.AudioContext ?? audioWindow.webkitAudioContext;
      if (!Ctor) return;
      context = new Ctor();
    }
    const ctx = context;
    if (ctx.state !== "running") void ctx.resume().catch(() => undefined);
    // A silent buffer played during the tap unlocks Web Audio on older iOS versions.
    if (typeof ctx.createBuffer === "function" && typeof ctx.createBufferSource === "function") {
      const source = ctx.createBufferSource();
      source.buffer = ctx.createBuffer(1, 1, 22050);
      source.connect(ctx.destination);
      source.start(0);
    }
  } catch {
    // Audio is optional; timers keep working without it.
  }
}

export function beginTimerAudio(source: TimerSource): void {
  cancelTimerAudio(source);
  active.add(source);
  cancelIdle();
  unlockTimerAudio();
}

export function resumeTimerAudio(source: TimerSource): void {
  active.add(source);
  cancelIdle();
  unlockTimerAudio();
}

export function endTimerAudio(source: TimerSource): void {
  active.delete(source);
  scheduleIdle();
}

export function cancelTimerAudio(source: TimerSource): void {
  versions[source] += 1;
  pending.delete(source);
  active.delete(source);
  scheduleIdle();
}

export function changeTimerSoundSetting(enabled: boolean): void {
  if (!enabled) {
    for (const source of ["rest", "segment"] as const) versions[source] += 1;
    stopMedia();
    for (const oscillator of playingNodes) {
      try { oscillator.stop(); } catch { /* Already stopped. */ }
      try { oscillator.disconnect(); } catch { /* Already disconnected. */ }
    }
    playingNodes.clear();
    releaseSession();
    return;
  }
  if (active.size > 0) unlockTimerAudio();
}

function synthesize(ctx: AudioContext, kind: ChimeKind): void {
  const base = ctx.currentTime + 0.005;
  for (const note of SOUNDS[kind]) {
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    const start = base + note.offset;
    const end = start + note.duration;
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(note.frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(note.volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, end - 0.005);
    gain.gain.linearRampToValueAtTime(0, end);
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.onended = () => {
      playingNodes.delete(oscillator);
      oscillator.disconnect();
      gain.disconnect();
    };
    oscillator.start(start);
    playingNodes.add(oscillator);
    oscillator.stop(end);
  }
}

function playWebAudio(kind: ChimeKind): boolean {
  const ctx = context;
  if (!ctx || ctx.state !== "running") return false;
  const mediaMode = holdSession(Math.ceil((durationOf(kind) + 0.005) * 1000) + 120);
  if (!mediaMode && getAudioSession() && isIOS() && mediaAvailable()) return false;
  try {
    synthesize(ctx, kind);
    return true;
  } catch {
    if (playingNodes.size === 0 && !mediaPlaying) releaseSession();
    return false;
  }
}

function fallbackToWebAudio(kind: ChimeKind): boolean {
  if (settings().timerSound === false) return false;
  const ctx = context;
  if (!ctx || ctx.state !== "running") return false;
  try {
    holdSession(Math.ceil((durationOf(kind) + 0.005) * 1000) + 120);
    synthesize(ctx, kind);
    return true;
  } catch {
    if (playingNodes.size === 0 && !mediaPlaying) releaseSession();
    return false;
  }
}

/** Plays one synthesized cue. Returns false when sound is off or unavailable. */
export function playTimerChime(kind: ChimeKind = "chime"): boolean {
  if (typeof window === "undefined" || settings().timerSound === false) return false;
  window.dispatchEvent(new CustomEvent(TIMER_CHIME_EVENT, { detail: kind }));
  const onFailure = () => {
    if (!hidden()) fallbackToWebAudio(kind);
  };
  if (prefersMedia() || (isIOS() && mediaAvailable() && (!context || context.state === "closed"))) {
    if (playMedia(kind, onFailure)) return true;
    return fallbackToWebAudio(kind);
  }
  if (playWebAudio(kind)) return true;
  if (isIOS() && mediaAvailable()) return playMedia(kind, onFailure);
  return false;
}

function vibrate(kind: ChimeKind): void {
  try {
    if (!settings().haptics) return;
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(kind === "tick" ? 12 : kind === "final" ? [40, 60, 40] : 30);
    }
  } catch {
    // Vibration is optional.
  }
}

function deliver(source: TimerSource, cue: Cue): void {
  if (cue.kind !== "tick" && !recent(cue.endedAt)) return;
  vibrate(cue.kind);
  if (settings().timerSound === false) return;
  if (prefersMedia()) {
    playTimerChime(cue.kind);
    return;
  }
  const ctx = context;
  if (ctx && ctx.state !== "running" && ctx.state !== "closed") {
    const version = versions[source];
    try {
      void ctx.resume().then(() => {
        if (versions[source] !== version || context !== ctx) return;
        if (!recent(cue.endedAt)) return;
        if (hidden()) {
          if (cue.kind !== "tick") pending.set(source, cue);
          return;
        }
        if (ctx.state === "running") playTimerChime(cue.kind);
      }).catch(() => undefined);
    } catch {
      // Audio is optional.
    }
    return;
  }
  playTimerChime(cue.kind);
}

const PRIORITY: Record<ChimeKind, number> = { tick: 0, chime: 1, final: 2 };

export function cueWorkoutTimer(source: TimerSource, kind: ChimeKind, endedAt: number): void {
  hook();
  const cue = { kind, endedAt };
  if (hidden() || flushing) {
    // Missed interval ticks are not replayed as a burst when the app returns.
    if (kind === "tick") {
      if (!hidden() && !pending.has(source) && Date.now() - endedAt < 1000) pending.set(source, cue);
      return;
    }
    if (recent(endedAt)) pending.set(source, cue);
    return;
  }
  deliver(source, cue);
}

/** Catch up to wall-clock time and play any recent chimes missed in the background. */
export function syncWorkoutTimers(): void {
  if (hidden() || flushing) return;
  flushing = true;
  try {
    for (const sync of syncers.values()) sync();
  } finally {
    flushing = false;
  }
  const cues = [...pending.entries()].filter(([, cue]) => recent(cue.endedAt));
  pending.clear();
  cues.sort((a, b) => PRIORITY[b[1].kind] - PRIORITY[a[1].kind] || b[1].endedAt - a[1].endedAt);
  const first = cues[0];
  if (first) deliver(first[0], first[1]);
  scheduleIdleIfNeeded();
}

function scheduleIdleIfNeeded(): void {
  if (active.size === 0) scheduleIdle();
}

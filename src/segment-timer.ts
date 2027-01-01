import { escapeHtml } from "./format";
import {
  beginTimerAudio,
  cancelTimerAudio,
  cueWorkoutTimer,
  endTimerAudio,
  registerTimerSync,
  resumeTimerAudio,
} from "./timer-sound";
import type { Exercise } from "./types";

export interface IntervalSpec {
  work: number;
  rest: number;
  rounds: number;
}

export interface SegmentSpec {
  name: string;
  /** Seconds for a single countdown, or the work length when intervals are set. */
  seconds: number;
  intervals?: IntervalSpec;
}

export type SegmentPhase = "work" | "rest" | "done";

export interface SegmentTimerState {
  name: string;
  phase: SegmentPhase;
  round: number;
  rounds: number;
  phaseTotalSec: number;
  remainingSec: number;
  paused: boolean;
  intervals: boolean;
}

interface Phase {
  phase: "work" | "rest";
  round: number;
  seconds: number;
}

interface Internal {
  name: string;
  phases: Phase[];
  rounds: number;
  intervals: boolean;
  index: number;
  phaseEndsAt: number;
  pausedRemainingMs: number | null;
  done: boolean;
  onTick: () => void;
  onPhaseDone: (() => void) | undefined;
  onDone: () => void;
}

let current: Internal | null = null;
let intervalId: number | null = null;
let wakeLock: { release(): Promise<void> } | null = null;
let wakeWanted = false;
let visibilityHooked = false;

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

/** Timer spec for an exercise, or null when it is measured in reps. */
function secondsFromLabel(text: string): number | null {
  const m = /(?:Time|Duration|Hold):\s*(\d+(?:\.\d+)?)\s*(sec|s|min|minute|minutes)\b/i.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  return /min/i.test(m[2]) ? Math.round(n * 60) : Math.round(n);
}

function intervalsFromLines(lines: string[]): IntervalSpec | null {
  const text = lines.join(" · ");
  const rounds = /Rounds:\s*(\d+)/i.exec(text);
  const work = /Work:\s*(\d+(?:\.\d+)?)\s*(sec|s|min)\b/i.exec(text);
  if (!rounds || !work) return null;
  const rest = /Rest:\s*(\d+(?:\.\d+)?)\s*(sec|s|min)\b/i.exec(text);
  const toSec = (n: string, unit: string) => /min/i.test(unit) ? Math.round(Number(n) * 60) : Math.round(Number(n));
  return {
    work: toSec(work[1], work[2]),
    rest: rest ? toSec(rest[1], rest[2]) : 0,
    rounds: Math.max(1, Number(rounds[1])),
  };
}

export function segmentSpec(exercise: Pick<Exercise, "name" | "durationSeconds" | "intervals"> & { lines?: string[] }): SegmentSpec | null {
  const lines = exercise.lines ?? [];
  const iv = exercise.intervals ?? intervalsFromLines(lines) ?? undefined;
  if (iv && iv.work > 0 && iv.rounds >= 1) {
    return {
      name: exercise.name,
      seconds: iv.work,
      intervals: { work: iv.work, rest: Math.max(0, iv.rest), rounds: Math.max(1, Math.round(iv.rounds)) },
    };
  }
  if (typeof exercise.durationSeconds === "number" && exercise.durationSeconds > 0) {
    return { name: exercise.name, seconds: Math.round(exercise.durationSeconds) };
  }
  if (lines.some((line) => /Reps:/i.test(line)) && !lines.some((line) => /(?:Time|Duration|Hold):/i.test(line))) return null;
  for (let i = lines.length - 1; i >= 0; i--) {
    const sec = secondsFromLabel(lines[i]);
    if (sec) return { name: exercise.name, seconds: sec };
  }
  return null;
}

export function buildPhases(spec: SegmentSpec): Phase[] {
  if (!spec.intervals) return [{ phase: "work", round: 1, seconds: spec.seconds }];
  const { work, rest, rounds } = spec.intervals;
  const phases: Phase[] = [];
  for (let round = 1; round <= rounds; round++) {
    phases.push({ phase: "work", round, seconds: work });
    // Rest follows every work round except the last.
    if (round < rounds && rest > 0) phases.push({ phase: "rest", round, seconds: rest });
  }
  return phases;
}

async function acquireWakeLock(): Promise<void> {
  wakeWanted = true;
  const nav = navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } };
  if (!nav.wakeLock || wakeLock) return;
  try {
    const lock = await nav.wakeLock.request("screen");
    if (!wakeWanted) {
      await lock.release().catch(() => undefined);
      return;
    }
    wakeLock = lock;
  } catch {
    wakeLock = null;
  }
}

function releaseWakeLock(): void {
  wakeWanted = false;
  const lock = wakeLock;
  wakeLock = null;
  if (lock) lock.release().catch(() => undefined);
}

function hookVisibility(onTick: () => void): void {
  if (visibilityHooked || typeof document === "undefined") return;
  visibilityHooked = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && wakeWanted) void acquireWakeLock();
    onTick();
  });
}

function clearTicker(): void {
  if (intervalId !== null) {
    window.clearInterval(intervalId);
    intervalId = null;
  }
}

function snapshot(): SegmentTimerState | null {
  if (!current) return null;
  const p = current.phases[Math.min(current.index, current.phases.length - 1)];
  let remainingMs: number;
  if (current.done) remainingMs = 0;
  else if (current.pausedRemainingMs !== null) remainingMs = current.pausedRemainingMs;
  else remainingMs = current.phaseEndsAt - Date.now();
  return {
    name: current.name,
    phase: current.done ? "done" : p.phase,
    round: p.round,
    rounds: current.rounds,
    phaseTotalSec: p.seconds,
    remainingSec: Math.max(0, Math.ceil(remainingMs / 1000)),
    paused: current.pausedRemainingMs !== null && !current.done,
    intervals: current.intervals,
  };
}

export function getSegmentTimer(): SegmentTimerState | null {
  return snapshot();
}

export function stopSegmentTimer(): void {
  const hadTimer = current !== null;
  clearTicker();
  releaseWakeLock();
  current = null;
  if (hadTimer) cancelTimerAudio("segment");
}

/**
 * Advances phases whose end time has passed. Missed interval phases produce at most
 * one soft tick; finishing the last phase produces the completion chime.
 */
function advance(onPhaseDone: (() => void) | undefined, onDone: () => void): void {
  const timer = current;
  if (!timer || timer.done || timer.pausedRemainingMs !== null) return;
  const now = Date.now();
  let changedAt: number | null = null;
  let guard = 0;
  while (!timer.done && now >= timer.phaseEndsAt && guard++ <= timer.phases.length) {
    const endedAt = timer.phaseEndsAt;
    if (timer.index >= timer.phases.length - 1) {
      timer.done = true;
      clearTicker();
      releaseWakeLock();
      onPhaseDone?.();
      cueWorkoutTimer("segment", timer.intervals ? "final" : "chime", endedAt);
      endTimerAudio("segment");
      onDone();
      return;
    }
    changedAt = endedAt;
    timer.index += 1;
    timer.phaseEndsAt += timer.phases[timer.index].seconds * 1000;
  }
  if (changedAt !== null) {
    onPhaseDone?.();
    cueWorkoutTimer("segment", "tick", changedAt);
  }
}

function syncSegmentTimer(): void {
  if (!current) return;
  const timer = current;
  advance(timer.onPhaseDone, timer.onDone);
  if (current === timer && !timer.done) timer.onTick();
}

export function startSegmentTimer(
  spec: SegmentSpec,
  onTick: () => void,
  onPhaseDone: (() => void) | undefined,
  onDone: () => void,
): void {
  stopSegmentTimer();
  beginTimerAudio("segment");
  registerTimerSync("segment", syncSegmentTimer);
  const phases = buildPhases(spec);
  current = {
    name: spec.name,
    phases,
    rounds: spec.intervals?.rounds ?? 1,
    intervals: Boolean(spec.intervals),
    index: 0,
    phaseEndsAt: Date.now() + phases[0].seconds * 1000,
    pausedRemainingMs: null,
    done: false,
    onTick,
    onPhaseDone,
    onDone,
  };
  void acquireWakeLock();
  hookVisibility(onTick);
  intervalId = window.setInterval(() => {
    advance(onPhaseDone, onDone);
    onTick();
  }, 250);
  onTick();
}

export function pauseSegmentTimer(): void {
  if (!current || current.done || current.pausedRemainingMs !== null) return;
  advance(current.onPhaseDone, current.onDone);
  if (!current || current.done) return;
  current.pausedRemainingMs = Math.max(0, current.phaseEndsAt - Date.now());
  clearTicker();
  releaseWakeLock();
}

export function resumeSegmentTimer(
  onTick: () => void,
  onPhaseDone: (() => void) | undefined,
  onDone: () => void,
): void {
  if (!current || current.done || current.pausedRemainingMs === null) return;
  current.phaseEndsAt = Date.now() + current.pausedRemainingMs;
  current.pausedRemainingMs = null;
  current.onTick = onTick;
  current.onPhaseDone = onPhaseDone;
  current.onDone = onDone;
  resumeTimerAudio("segment");
  void acquireWakeLock();
  intervalId = window.setInterval(() => {
    advance(onPhaseDone, onDone);
    onTick();
  }, 250);
  onTick();
}

/** Back to the start of round 1, paused, with the timer still shown. */
export function resetSegmentTimer(): void {
  if (!current) return;
  clearTicker();
  releaseWakeLock();
  cancelTimerAudio("segment");
  current.index = 0;
  current.done = false;
  current.pausedRemainingMs = current.phases[0].seconds * 1000;
  current.phaseEndsAt = Date.now() + current.pausedRemainingMs;
}

export function segmentStartLabel(spec: SegmentSpec): string {
  return "Start " + formatClock(spec.seconds);
}

export function segmentButtonHtml(exercise: Pick<Exercise, "name" | "durationSeconds" | "intervals"> & { lines?: string[] }, key: string): string {
  const spec = segmentSpec(exercise);
  if (!spec) return "";
  const detail = spec.intervals
    ? spec.intervals.rounds + " rounds, work " + formatClock(spec.intervals.work) +
      (spec.intervals.rest > 0 ? ", rest " + formatClock(spec.intervals.rest) : "")
    : formatClock(spec.seconds);
  return '<div class="seg-start-row"><button type="button" class="seg-start" data-action="segment-start" data-timer-key="' +
    escapeHtml(key) + '" aria-label="' + escapeHtml(segmentStartLabel(spec) + " timer for " + exercise.name + ", " + detail) +
    '"><span class="seg-play" aria-hidden="true">▶</span>' + escapeHtml(segmentStartLabel(spec)) + "</button></div>";
}

export function segmentTimerHtml(timer: SegmentTimerState | null): string {
  if (!timer) return "";
  const r = 26;
  const circ = 2 * Math.PI * r;
  const frac = timer.phaseTotalSec > 0 ? Math.max(0, Math.min(1, timer.remainingSec / timer.phaseTotalSec)) : 0;
  const dashOffset = circ * (1 - (timer.phase === "done" ? 0 : frac));
  const phaseLabel = timer.phase === "done" ? "Done" : timer.phase === "rest" ? "Rest" : timer.intervals ? "Work" : "Timer";
  const roundLabel = timer.intervals ? "Round " + timer.round + " of " + timer.rounds : "";
  const status = timer.phase === "done" ? "Done" : timer.paused ? "Paused" : phaseLabel;
  const tone = timer.phase === "rest" ? "rest" : timer.phase === "done" ? "done" : "work";
  const pauseBtn = timer.phase === "done"
    ? ""
    : timer.paused
      ? '<button type="button" class="seg-ctl primary" data-action="segment-resume">Resume</button>'
      : '<button type="button" class="seg-ctl primary" data-action="segment-pause">Pause</button>';
  return '<div class="timer-float seg-float" role="timer" aria-live="off" data-segment-timer data-phase="' + tone + '">' +
    '<div class="timer seg">' +
    '<div class="seg-ring"><svg viewBox="0 0 60 60" aria-hidden="true">' +
    '<circle cx="30" cy="30" r="' + r + '" fill="none" stroke="var(--ring-track)" stroke-width="5" />' +
    '<circle class="seg-progress" cx="30" cy="30" r="' + r + '" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" ' +
    'stroke-dasharray="' + circ.toFixed(1) + '" stroke-dashoffset="' + dashOffset.toFixed(1) + '" transform="rotate(-90 30 30)" />' +
    '</svg><div class="seg-clock">' + (timer.phase === "done" ? "✓" : formatClock(timer.remainingSec)) + "</div></div>" +
    '<div class="grow"><div class="k">' + escapeHtml(timer.name) + "</div>" +
    '<div class="seg-phase"><span class="seg-badge ' + tone + '">' + escapeHtml(status) + "</span>" +
    (roundLabel ? '<span class="seg-round">' + escapeHtml(roundLabel) + "</span>" : "") + "</div>" +
    '<div class="seg-bar" aria-hidden="true"><div class="seg-bar-fill ' + tone + '" style="width:' +
    ((timer.phase === "done" ? 1 : 1 - frac) * 100).toFixed(1) + '%"></div></div></div>' +
    '<div class="seg-ctls">' + pauseBtn +
    '<button type="button" class="seg-ctl" data-action="segment-reset">Reset</button>' +
    '<button type="button" class="seg-ctl" data-action="segment-close" aria-label="Close Timer">Close</button>' +
    "</div></div></div>";
}

import { escapeHtml } from "./format";
import { beginTimerAudio, cancelTimerAudio, cueWorkoutTimer, endTimerAudio, registerTimerSync } from "./timer-sound";

export interface RestTimerState {
  exercise: string;
  totalSec: number;
  remainingSec: number;
  endsAt: number;
}

let current: RestTimerState | null = null;
let intervalId: number | null = null;
let tickHandler: ((state: RestTimerState | null) => void) | null = null;
let doneHandler: (() => void) | null = null;

function clearRestTimer(): void {
  if (intervalId !== null) {
    window.clearInterval(intervalId);
    intervalId = null;
  }
  current = null;
  tickHandler = null;
  doneHandler = null;
}

function finishRestTimer(): void {
  if (!current) return;
  const endedAt = current.endsAt;
  const tick = tickHandler;
  const done = doneHandler;
  clearRestTimer();
  cueWorkoutTimer("rest", "chime", endedAt);
  endTimerAudio("rest");
  tick?.(null);
  done?.();
}

export function getRestTimer(): RestTimerState | null {
  if (!current) return null;
  const rem = Math.max(0, Math.ceil((current.endsAt - Date.now()) / 1000));
  current.remainingSec = rem;
  if (rem <= 0) {
    finishRestTimer();
    return null;
  }
  return current;
}

export function stopRestTimer(): void {
  const hadTimer = current !== null;
  clearRestTimer();
  if (hadTimer) cancelTimerAudio("rest");
}

export function syncRestTimer(): void {
  const before = current;
  if (!before) return;
  const state = getRestTimer();
  if (before === current) tickHandler?.(state);
}

function updateRestTimer(): void {
  const state = getRestTimer();
  if (state) tickHandler?.(state);
}

export function startRestTimer(
  seconds: number,
  exercise: string,
  onTick: (state: RestTimerState | null) => void,
  onDone: () => void,
): void {
  stopRestTimer();
  beginTimerAudio("rest");
  registerTimerSync("rest", syncRestTimer);
  const total = Math.max(1, Math.round(seconds));
  current = {
    exercise,
    totalSec: total,
    remainingSec: total,
    endsAt: Date.now() + total * 1000,
  };
  tickHandler = onTick;
  doneHandler = onDone;
  intervalId = window.setInterval(() => {
    if (!current) return;
    updateRestTimer();
  }, 500);
  onTick(current);
}

function formatClock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function restTimerHtml(timer: RestTimerState | null): string {
  if (!timer) return "";
  const r = 19;
  const circ = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, timer.remainingSec / Math.max(timer.totalSec, 1)));
  const dashOffset = circ * (1 - frac);
  return `<div class="timer-float" role="status" aria-live="polite" data-rest-timer>
    <div class="timer">
      <svg class="ring2" viewBox="0 0 46 46" aria-hidden="true">
        <circle cx="23" cy="23" r="${r}" fill="none" stroke="var(--ring-track)" stroke-width="4" />
        <circle cx="23" cy="23" r="${r}" fill="none" stroke="var(--tint)" stroke-width="4" stroke-linecap="round"
          stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${dashOffset.toFixed(1)}" transform="rotate(-90 23 23)" />
      </svg>
      <div class="grow">
        <div class="k">Rest · ${escapeHtml(timer.exercise)}</div>
        <div class="v">${formatClock(timer.remainingSec)}</div>
      </div>
      <button type="button" class="skip" data-action="skip-rest">Skip Rest</button>
    </div>
  </div>`;
}

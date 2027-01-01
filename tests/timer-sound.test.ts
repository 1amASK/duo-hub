import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Tone {
  frequency: number;
  volume: number;
  start: number;
  end: number;
  type: string;
}

let contexts: MockAudioContext[] = [];
let events: string[] = [];
let storage: Map<string, string>;
let doc: EventTarget & { visibilityState: string };
let win: EventTarget & Record<string, unknown>;
let vibrate: ReturnType<typeof vi.fn>;

function param(onSet: (value: number) => void) {
  return {
    setValueAtTime: vi.fn((value: number) => onSet(value)),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  };
}

class MockAudioContext {
  state = "suspended";
  currentTime = 0;
  destination = {};
  tones: Tone[] = [];
  resume = vi.fn(async () => { this.state = "running"; });
  suspend = vi.fn(async () => { this.state = "suspended"; });
  constructor() { contexts.push(this); }
  createGain() {
    const gain = {
      volume: 0,
      gain: null as unknown as ReturnType<typeof param> & Record<string, unknown>,
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
    const p = param(() => undefined);
    p.linearRampToValueAtTime = vi.fn((value: number) => {
      gain.volume = Math.max(gain.volume, value);
    });
    gain.gain = p;
    return gain;
  }
  createOscillator() {
    const tone: Tone = { frequency: 0, volume: 0, start: 0, end: 0, type: "" };
    let target: ReturnType<MockAudioContext["createGain"]> | null = null;
    const osc = {
      type: "sine",
      frequency: param((value) => { tone.frequency = value; }),
      onended: null,
      connect: vi.fn((node: ReturnType<MockAudioContext["createGain"]>) => { target = node; }),
      disconnect: vi.fn(),
      start: vi.fn((time: number) => { tone.start = time; tone.type = osc.type; }),
      stop: vi.fn((time: number) => {
        tone.end = time;
        tone.volume = target?.volume ?? 0;
        this.tones.push(tone);
      }),
    };
    return osc;
  }
}

async function load() {
  const sound = await import("../src/timer-sound");
  const rest = await import("../src/timer");
  const segment = await import("../src/segment-timer");
  const settings = await import("../src/settings");
  return { sound, rest, segment, settings };
}
let m: Awaited<ReturnType<typeof load>>;
const noop = () => undefined;

function visibility(state: "visible" | "hidden") {
  doc.visibilityState = state;
  doc.dispatchEvent(new Event("visibilitychange"));
}

async function flush() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-01-02T10:00:00-08:00"));
  contexts = [];
  events = [];
  storage = new Map();
  doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  win = Object.assign(new EventTarget(), {
    AudioContext: MockAudioContext,
    setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
    clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  }) as unknown as EventTarget & Record<string, unknown>;
  win.addEventListener("duo-hub-timer-chime", (event) => events.push((event as CustomEvent<string>).detail));
  vibrate = vi.fn();
  vi.stubGlobal("window", win);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("navigator", { vibrate });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, String(value)); },
    removeItem: (key: string) => { storage.delete(key); },
  });
  m = await load();
});

afterEach(() => {
  m.rest.stopRestTimer();
  m.segment.stopSegmentTimer();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("workout timer sounds", () => {
  it("unlocks audio when a rest timer starts and plays one short two-tone chime at the end", () => {
    expect(contexts).toHaveLength(0);
    const done = vi.fn();
    m.rest.startRestTimer(5, "Press", noop, done);
    expect(contexts).toHaveLength(1);
    const ctx = contexts[0];
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    expect(m.rest.getRestTimer()?.endsAt).toBe(Date.now() + 5000);
    vi.advanceTimersByTime(4500);
    expect(events).toEqual([]);
    expect(ctx.suspend).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(done).toHaveBeenCalledTimes(1);
    expect(events).toEqual(["chime"]);
    expect(ctx.tones).toHaveLength(2);
    expect(ctx.tones[0].frequency).not.toBe(ctx.tones[1].frequency);
    const duration = ctx.tones[1].end - ctx.tones[0].start;
    expect(duration).toBeGreaterThanOrEqual(0.3);
    expect(duration).toBeLessThanOrEqual(0.5);
    expect(vibrate).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2000);
    expect(events).toEqual(["chime"]);
    expect(ctx.suspend).toHaveBeenCalledTimes(1);
  });

  it("plays the regular chime when a timed segment ends", () => {
    m.segment.startSegmentTimer({ name: "Plank", seconds: 3 }, noop, undefined, noop);
    vi.advanceTimersByTime(3000);
    expect(events).toEqual(["chime"]);
    expect(m.segment.getSegmentTimer()?.phase).toBe("done");
  });

  it("plays softer ticks between interval phases and a distinct final chime", () => {
    m.segment.startSegmentTimer(
      { name: "Rope", seconds: 2, intervals: { work: 2, rest: 1, rounds: 2 } },
      noop, undefined, noop,
    );
    vi.advanceTimersByTime(2000);
    expect(events).toEqual(["tick"]);
    vi.advanceTimersByTime(1000);
    expect(events).toEqual(["tick", "tick"]);
    vi.advanceTimersByTime(2000);
    expect(events).toEqual(["tick", "tick", "final"]);
    const tones = contexts[0].tones;
    expect(tones[0].volume).toBeLessThan(tones[2].volume);
    const final = tones.slice(2);
    expect(final.length).toBeGreaterThanOrEqual(3);
    expect(final[final.length - 1].end - final[0].start).toBeLessThanOrEqual(0.5);
    expect(final[0].frequency).not.toBe(659.25);
  });

  it("does not chime for skipped, paused, reset or closed timers and resumes audio on Resume", async () => {
    m.rest.startRestTimer(3, "Press", noop, noop);
    m.rest.stopRestTimer();
    m.segment.startSegmentTimer({ name: "Plank", seconds: 5 }, noop, undefined, noop);
    vi.advanceTimersByTime(1000);
    m.segment.pauseSegmentTimer();
    vi.advanceTimersByTime(10000);
    contexts[0].state = "suspended";
    m.segment.resumeSegmentTimer(noop, undefined, noop);
    expect(contexts[0].state).toBe("running");
    m.segment.resetSegmentTimer();
    vi.advanceTimersByTime(10000);
    expect(events).toEqual([]);
    m.segment.resumeSegmentTimer(noop, undefined, noop);
    m.segment.stopSegmentTimer();
    vi.advanceTimersByTime(10000);
    await flush();
    expect(events).toEqual([]);
    expect(contexts).toHaveLength(1);
  });

  it("keeps audio running until both concurrent timers finish", () => {
    m.rest.startRestTimer(2, "Press", noop, noop);
    m.segment.startSegmentTimer({ name: "Plank", seconds: 6 }, noop, undefined, noop);
    vi.advanceTimersByTime(4000);
    expect(contexts).toHaveLength(1);
    expect(contexts[0].suspend).not.toHaveBeenCalled();
    vi.advanceTimersByTime(4000);
    expect(events).toEqual(["chime", "chime"]);
    expect(contexts[0].suspend).toHaveBeenCalledTimes(1);
  });

  it("defaults to on, including for older saved settings, and saves the toggle on the device", () => {
    expect(m.settings.readSettings().timerSound).toBe(true);
    storage.set("duo-hub-settings", JSON.stringify({ theme: "dark", haptics: true }));
    expect(m.settings.readSettings().timerSound).toBe(true);
    m.settings.writeSettings({ ...m.settings.readSettings(), timerSound: false });
    expect(m.settings.readSettings().timerSound).toBe(false);
  });

  it("stays silent when Timer Sound is off and keeps vibration independent", () => {
    m.settings.writeSettings({ ...m.settings.readSettings(), timerSound: false });
    m.rest.startRestTimer(2, "Press", noop, noop);
    expect(contexts).toHaveLength(0);
    vi.advanceTimersByTime(2000);
    expect(events).toEqual([]);
    expect(vibrate).toHaveBeenCalledTimes(1);

    m.settings.writeSettings({ ...m.settings.readSettings(), timerSound: true, haptics: false });
    m.rest.startRestTimer(2, "Press", noop, noop);
    m.settings.writeSettings({ ...m.settings.readSettings(), timerSound: false });
    m.sound.changeTimerSoundSetting(false);
    vi.advanceTimersByTime(2000);
    expect(events).toEqual([]);
    expect(contexts[0].tones).toEqual([]);
    expect(vibrate).toHaveBeenCalledTimes(1);
  });

  it("works on devices without vibration or Web Audio and supports webkitAudioContext", () => {
    vi.stubGlobal("navigator", {});
    delete win.AudioContext;
    win.webkitAudioContext = MockAudioContext;
    m.rest.startRestTimer(1, "Press", noop, noop);
    expect(() => vi.advanceTimersByTime(1000)).not.toThrow();
    expect(contexts[0].tones).toHaveLength(2);

    contexts[0].state = "closed";
    delete win.webkitAudioContext;
    const done = vi.fn();
    m.rest.startRestTimer(1, "Press", noop, done);
    expect(() => vi.advanceTimersByTime(1000)).not.toThrow();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it.each([
    { delay: 0, play: true },
    { delay: 59_000, play: true },
    { delay: 60_000, play: true },
    { delay: 61_000, play: false },
  ])("defers a background chime and checks how long ago it ended ($delay ms)", async ({ delay, play }) => {
    const done = vi.fn();
    m.rest.startRestTimer(3, "Press", noop, done);
    visibility("hidden");
    vi.advanceTimersByTime(3000);
    expect(done).toHaveBeenCalledTimes(1);
    expect(events).toEqual([]);
    contexts[0].state = "suspended";
    vi.setSystemTime(Date.now() + delay);
    visibility("visible");
    await flush();
    expect(events).toEqual(play ? ["chime"] : []);
    visibility("visible");
    await flush();
    expect(events).toEqual(play ? ["chime"] : []);
  });

  it("catches up immediately from wall-clock time when JavaScript was frozen in the background", () => {
    const restDone = vi.fn();
    const segmentDone = vi.fn();
    m.rest.startRestTimer(4, "Press", noop, restDone);
    m.segment.startSegmentTimer(
      { name: "Rope", seconds: 2, intervals: { work: 2, rest: 1, rounds: 3 } },
      noop, undefined, segmentDone,
    );
    visibility("hidden");
    // No JavaScript timers run while iOS suspends the app.
    vi.setSystemTime(Date.now() + 12_000);
    visibility("visible");
    expect(restDone).toHaveBeenCalledTimes(1);
    expect(segmentDone).toHaveBeenCalledTimes(1);
    expect(m.segment.getSegmentTimer()?.phase).toBe("done");
    expect(events).toEqual(["final"]);
  });

  it("does not replay missed interval ticks after returning from the background", () => {
    m.segment.startSegmentTimer(
      { name: "Rope", seconds: 10, intervals: { work: 10, rest: 5, rounds: 3 } },
      noop, undefined, noop,
    );
    visibility("hidden");
    vi.advanceTimersByTime(16_000);
    expect(events).toEqual([]);
    visibility("visible");
    expect(m.segment.getSegmentTimer()).toMatchObject({ phase: "work", round: 2, remainingSec: 9 });
    expect(events).toEqual([]);
    vi.advanceTimersByTime(9000);
    expect(events).toEqual(["tick"]);
  });

  it("still chimes once when rendering notices an expired rest timer before its interval", () => {
    const done = vi.fn();
    m.rest.startRestTimer(2, "Press", noop, done);
    vi.setSystemTime(Date.now() + 2100);
    expect(m.rest.getRestTimer()).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(done).toHaveBeenCalledTimes(1);
    expect(events).toEqual(["chime"]);
  });
});

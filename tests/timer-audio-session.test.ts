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


const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";

let session: { type: string };
let changes: string[];
let elements: MockAudio[];

class MockAudio {
  src = "";
  preload = "";
  muted = false;
  currentTime = 0;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  plays: string[] = [];
  pause = vi.fn();
  reject: Error | null = null;
  constructor() { elements.push(this); }
  setAttribute() {}
  play() {
    this.plays.push(this.src);
    if (this.reject) return Promise.reject(this.reject);
    return Promise.resolve();
  }
}

function decode(uri: string) {
  expect(uri.startsWith("data:audio/wav;base64,")).toBe(true);
  const binary = atob(uri.split(",")[1]);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  let peak = 0;
  for (let i = 44; i + 1 < bytes.length; i += 2) peak = Math.max(peak, Math.abs(view.getInt16(i, true)));
  return { header: binary.slice(0, 4) + binary.slice(8, 12), peak, length: bytes.length };
}

function modernIOS() {
  let type = "auto";
  changes = [];
  session = {
    get type() { return type; },
    set type(value: string) { type = value; changes.push(value); },
  };
  vi.stubGlobal("navigator", { userAgent: iphone, vibrate, audioSession: session });
  win.Audio = MockAudio;
}

function olderIOS() {
  vi.stubGlobal("navigator", { userAgent: iphone.replace("17_0", "16_3"), vibrate });
  win.Audio = MockAudio;
}

beforeEach(() => {
  elements = [];
  changes = [];
});

describe("iPhone timer audio", () => {
  it("uses playback mode only while a chime sounds and restores auto afterward", () => {
    modernIOS();
    m.rest.startRestTimer(2, "Press", noop, noop);
    expect(session.type).toBe("auto");
    vi.advanceTimersByTime(1999);
    expect(changes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(events).toEqual(["chime"]);
    expect(contexts[0].tones).toHaveLength(2);
    expect(session.type).toBe("playback");
    expect(elements).toHaveLength(0);
    vi.advanceTimersByTime(450);
    expect(session.type).toBe("playback");
    vi.advanceTimersByTime(150);
    expect(session.type).toBe("auto");
    expect(changes).toEqual(["playback", "auto"]);
  });

  it("records the mode before synthesizing the first tone", () => {
    modernIOS();
    m.sound.unlockTimerAudio();
    const ctx = contexts[0];
    const create = ctx.createOscillator.bind(ctx);
    const modes: string[] = [];
    ctx.createOscillator = () => { modes.push(session.type); return create(); };
    m.sound.playTimerChime();
    expect(modes).toEqual(["playback", "playback"]);
  });

  it("keeps playback mode until the last overlapping chime finishes", () => {
    modernIOS();
    m.sound.unlockTimerAudio();
    m.sound.playTimerChime("final");
    vi.advanceTimersByTime(100);
    m.sound.playTimerChime("tick");
    vi.advanceTimersByTime(400);
    expect(session.type).toBe("playback");
    vi.advanceTimersByTime(200);
    expect(session.type).toBe("auto");

    m.sound.playTimerChime("tick");
    vi.advanceTimersByTime(100);
    m.sound.playTimerChime("chime");
    vi.advanceTimersByTime(300);
    expect(session.type).toBe("playback");
    vi.advanceTimersByTime(400);
    expect(session.type).toBe("auto");
  });

  it("does not change the audio session when Timer Sound is off and restores it when switched off mid-chime", () => {
    modernIOS();
    m.settings.writeSettings({ ...m.settings.readSettings(), timerSound: false });
    m.rest.startRestTimer(1, "Press", noop, noop);
    vi.advanceTimersByTime(1000);
    expect(m.sound.playTimerChime()).toBe(false);
    expect(changes).toEqual([]);

    m.settings.writeSettings({ ...m.settings.readSettings(), timerSound: true });
    m.rest.startRestTimer(1, "Press", noop, noop);
    vi.advanceTimersByTime(1000);
    expect(session.type).toBe("playback");
    m.settings.writeSettings({ ...m.settings.readSettings(), timerSound: false });
    m.sound.changeTimerSoundSetting(false);
    expect(session.type).toBe("auto");
  });

  it("restores the default mode when the page is hidden or closed", () => {
    modernIOS();
    m.sound.unlockTimerAudio();
    m.sound.playTimerChime();
    win.dispatchEvent(new Event("pagehide"));
    expect(session.type).toBe("auto");
  });

  it("unlocks one HTML audio element on Start for older iOS and plays generated WAV chimes later", () => {
    olderIOS();
    m.rest.startRestTimer(2, "Press", noop, noop);
    expect(elements).toHaveLength(1);
    const audio = elements[0];
    expect(audio.plays).toHaveLength(1);
    expect(decode(audio.plays[0])).toMatchObject({ header: "RIFFWAVE", peak: 0 });
    expect(audio.pause).toHaveBeenCalled();

    vi.advanceTimersByTime(2000);
    expect(audio.plays).toHaveLength(2);
    expect(decode(audio.plays[1])).toMatchObject({ header: "RIFFWAVE" });
    expect(decode(audio.plays[1]).peak).toBeGreaterThan(1000);
    expect(contexts[0].tones).toHaveLength(0);
    audio.onended?.();

    m.sound.playTimerChime("tick");
    audio.onended?.();
    m.sound.playTimerChime("final");
    expect(events).toEqual(["chime", "tick", "final"]);
    expect(elements).toHaveLength(1);
    const sounds = audio.plays.slice(1);
    expect(new Set(sounds).size).toBe(3);
  });

  it("uses HTML audio on older iPads even without Web Audio or a running context", () => {
    vi.stubGlobal("navigator", { userAgent: "Macintosh", platform: "MacIntel", maxTouchPoints: 5 });
    win.Audio = MockAudio;
    delete win.AudioContext;
    m.rest.startRestTimer(1, "Press", noop, noop);
    vi.advanceTimersByTime(1000);
    expect(elements).toHaveLength(1);
    expect(elements[0].plays).toHaveLength(2);
  });

  it("respects Timer Sound on older iOS and unlocks again when playback was blocked", async () => {
    olderIOS();
    m.settings.writeSettings({ ...m.settings.readSettings(), timerSound: false });
    m.rest.startRestTimer(1, "Press", noop, noop);
    vi.advanceTimersByTime(1000);
    expect(elements).toHaveLength(0);

    m.settings.writeSettings({ ...m.settings.readSettings(), timerSound: true });
    m.sound.unlockTimerAudio();
    const audio = elements[0];
    audio.reject = Object.assign(new Error("Blocked"), { name: "NotAllowedError" });
    m.sound.playTimerChime();
    await flush();
    audio.reject = null;
    const before = audio.plays.length;
    m.sound.unlockTimerAudio();
    expect(audio.plays).toHaveLength(before + 1);
    expect(decode(audio.plays[before]).peak).toBe(0);

    m.sound.playTimerChime();
    const pauses = audio.pause.mock.calls.length;
    m.settings.writeSettings({ ...m.settings.readSettings(), timerSound: false });
    m.sound.changeTimerSoundSetting(false);
    expect(audio.pause.mock.calls.length).toBeGreaterThan(pauses);
    const count = audio.plays.length;
    expect(m.sound.playTimerChime()).toBe(false);
    expect(audio.plays).toHaveLength(count);
  });

  it("falls back to HTML audio if the audio session cannot switch to playback", () => {
    vi.stubGlobal("navigator", {
      userAgent: iphone,
      audioSession: {
        get type() { return "auto"; },
        set type(value: string) { if (value === "playback") throw new Error("Unsupported"); },
      },
    });
    win.Audio = MockAudio;
    m.rest.startRestTimer(1, "Press", noop, noop);
    expect(() => vi.advanceTimersByTime(1000)).not.toThrow();
    expect(elements).toHaveLength(1);
    expect(decode(elements[0].plays[0]).peak).toBeGreaterThan(1000);
  });
});

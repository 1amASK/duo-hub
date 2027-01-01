import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

interface AudioLog {
  chimes: string[];
  contexts: number;
  createdInGesture: boolean[];
  frequencies: number[];
}

type AudioWindow = Window & { audioLog: AudioLog };

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

async function openWorkout(page: Page): Promise<void> {
  const snapshot = JSON.parse(readFileSync("sample-snapshot.json", "utf8"));
  const workout = snapshot.today.workout;
  const press = workout.supersets[0].exercises[0];
  press.name = "Sample press";
  press.restSeconds = 3;
  workout.finishers[0].name = "Sample hold";
  workout.finishers[0].durationSeconds = 3;
  delete workout.finishers[0].intervals;
  workout.finishers[1].name = "Sample intervals";
  workout.finishers[1].intervals = { work: 2, rest: 1, rounds: 2 };

  await page.route("**/snapshot.json", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(snapshot) }),
  );
  await page.addInitScript(() => {
    const w = window as unknown as AudioWindow & Record<string, unknown>;
    w.audioLog = { chimes: [], contexts: 0, createdInGesture: [], frequencies: [] };
    window.addEventListener("duo-hub-timer-chime", (event) => {
      w.audioLog.chimes.push((event as CustomEvent<string>).detail);
    });
    const parameter = () => ({
      setValueAtTime(_value: number, _time: number) {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
    });
    class TestAudioContext {
      state = "suspended";
      currentTime = 0;
      destination = {};
      constructor() {
        w.audioLog.contexts += 1;
        w.audioLog.createdInGesture.push(navigator.userActivation.isActive);
      }
      async resume() { this.state = "running"; }
      async suspend() { this.state = "suspended"; }
      createGain() {
        return { gain: parameter(), connect() {}, disconnect() {} };
      }
      createOscillator() {
        const frequency = parameter();
        let value = 0;
        frequency.setValueAtTime = (v: number) => { value = v; };
        return {
          type: "sine",
          frequency,
          onended: null,
          connect() {},
          disconnect() {},
          start() { w.audioLog.frequencies.push(value); },
          stop() {},
        };
      }
    }
    w.AudioContext = TestAudioContext;
  });
  await page.clock.install({ time: new Date("2027-03-18T13:10:00.000Z") });
  await page.goto("/#/workouts");
  await expect(page.locator('[data-action="segment-start"][data-timer-key="Sample hold"]').first()).toBeVisible();
  await page.clock.pauseAt(new Date("2027-03-18T13:11:00.000Z"));
}

async function log(page: Page): Promise<AudioLog> {
  return page.evaluate(() => (window as unknown as AudioWindow).audioLog);
}

async function setHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value ? "hidden" : "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

async function startSegment(page: Page, name = "Sample hold"): Promise<void> {
  await page.locator('[data-action="segment-start"][data-timer-key="' + name + '"]').first().click();
  await expect(page.locator("[data-segment-timer]")).toBeVisible();
}

test("rest timer calls the chime when it ends", async ({ page }) => {
  await openWorkout(page);
  expect((await log(page)).contexts).toBe(0);
  await page.locator('[data-action="toggle-set"][data-exercise="Sample press"][data-index="0"]').first().click();
  await expect(page.locator("[data-rest-timer]").first()).toBeVisible();
  expect((await log(page)).createdInGesture).toEqual([true]);
  await page.clock.runFor(2500);
  expect((await log(page)).chimes).toEqual([]);
  await page.clock.runFor(1000);
  await expect.poll(async () => (await log(page)).chimes).toEqual(["chime"]);
  expect((await log(page)).frequencies).toEqual([659.25, 880]);
});

test("timed segment chimes once and interval timer ticks before its final chime", async ({ page }) => {
  await openWorkout(page);
  await startSegment(page);
  expect((await log(page)).createdInGesture).toEqual([true]);
  await page.clock.runFor(2000);
  expect((await log(page)).chimes).toEqual([]);
  await page.clock.runFor(1250);
  await expect(page.locator("[data-segment-timer]")).toContainText("Done");
  expect((await log(page)).chimes).toEqual(["chime"]);

  await startSegment(page, "Sample intervals");
  await page.clock.runFor(2000);
  expect((await log(page)).chimes).toEqual(["chime", "tick"]);
  await page.clock.runFor(1000);
  expect((await log(page)).chimes).toEqual(["chime", "tick", "tick"]);
  await page.clock.runFor(2250);
  expect((await log(page)).chimes).toEqual(["chime", "tick", "tick", "final"]);
});

test("Timer Sound setting turns chimes off and persists after reloading", async ({ page }) => {
  await openWorkout(page);
  await page.goto("/#/settings");
  const toggle = page.getByRole("switch", { name: "Timer Sound" });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await page.reload();
  await expect(page.getByRole("switch", { name: "Timer Sound" })).toHaveAttribute("aria-checked", "false");

  await page.locator('[data-action="tab"][data-tab="workouts"]').first().click();
  await startSegment(page);
  await page.clock.runFor(3500);
  await expect(page.locator("[data-segment-timer]")).toContainText("Done");
  expect((await log(page)).chimes).toEqual([]);

  await page.locator('[data-action="tab"][data-tab="settings"]').first().click();
  await page.getByRole("switch", { name: "Timer Sound" }).click();
  await expect(page.getByRole("switch", { name: "Timer Sound" })).toHaveAttribute("aria-checked", "true");
  await page.locator('[data-action="tab"][data-tab="workouts"]').first().click();
  await startSegment(page);
  await page.clock.runFor(3500);
  expect((await log(page)).chimes).toEqual(["chime"]);
});

test("background completion chimes on return only within 60 seconds", async ({ page }) => {
  await openWorkout(page);
  await startSegment(page);
  await setHidden(page, true);
  await page.clock.runFor(3500);
  expect((await log(page)).chimes).toEqual([]);
  await setHidden(page, false);
  expect((await log(page)).chimes).toEqual(["chime"]);

  await startSegment(page);
  await setHidden(page, true);
  await page.clock.fastForward(65_000);
  await setHidden(page, false);
  await expect(page.locator("[data-segment-timer]")).toContainText("Done");
  expect((await log(page)).chimes).toEqual(["chime"]);
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { parseSnapshot, parseSnapshotJson } from "../src/validate";

const sample = JSON.parse(readFileSync(resolve("sample-snapshot.json"), "utf8")) as unknown;
const schema = JSON.parse(readFileSync(resolve("schema/snapshot.schema.json"), "utf8")) as object;

describe("snapshot validation", () => {
  it("accepts the fake sample snapshot against the JSON schema", () => {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);
    const validate = ajv.compile(schema);
    expect(validate(sample)).toBe(true);
  });

  it("parses the fake sample snapshot", () => {
    const result = parseSnapshot(sample);
    expect(result.ok).toBe(true);
    expect(result.snapshot?.today.workout.name).toBe("Sample Strength");
    expect(result.snapshot?.schemaVersion).toBe(2);
    expect(result.snapshot?.money.accounts.every((account) => !account.last4 || /^\d{4}$/.test(account.last4))).toBe(true);
    expect(result.snapshot?.today.coursera?.course).toBe("Sample Analytics Course");
    expect(result.snapshot?.money.tsp?.name).toBe("Sample TSP");
    expect(result.snapshot?.today.coursera?.challenges[0]).toEqual({ title: "Practice quiz", due: "2027-03-16" });
    expect(result.snapshot?.schedule.days[0]?.blocks[0]?.title).toBe("Wake");
    expect(result.snapshot?.money.history[0]?.date).toBe("2026-12-18");
  });

  it("still parses a version 1 snapshot and hides missing v2 sections", () => {
    const v1 = {
      schemaVersion: 1,
      generatedAt: "2027-03-18T05:12:00-07:00",
      today: {
        date: "2027-03-18",
        dayType: "Sample day",
        workout: {
          name: "Sample Strength",
          window: "05:40–06:25",
          focus: "Push / Pull",
          chips: [{ label: "Time", value: "42 min" }],
          supersets: [
            {
              title: "Superset 1",
              rounds: 3,
              restSec: 40,
              exercises: [{ name: "Sample press", lines: ["Sets: 3 · Reps: 8"], image: null, alt: null }],
            },
          ],
        },
      },
      schedule: { days: [{ date: "2027-03-18", blocks: [{ start: "05:20", end: null, label: "Wake" }] }] },
      money: {
        month: "2027-03",
        spent: 10,
        target: 920,
        cap: 1100,
        projected: 640,
        paceStatus: "on_track",
        lines: [],
        accounts: [],
        recurring: [],
      },
      config: { chatUrl: "" },
    };
    const result = parseSnapshot(v1);
    expect(result.snapshot).not.toBeNull();
    expect(result.snapshot?.schemaVersion).toBe(1);
    expect(result.snapshot?.today.coursera).toBeUndefined();
    expect(result.snapshot?.money.netWorth).toBeUndefined();
    expect(result.snapshot?.money.transactions).toEqual([]);
  });

  it("fails soft on a broken exercise but keeps the rest of the workout", () => {
    const broken = structuredClone(sample) as {
      today: { workout: { supersets: { exercises: unknown[] }[] } };
    };
    broken.today.workout.supersets[0].exercises[0] = { name: "Broken move" };
    const result = parseSnapshot(broken);
    expect(result.snapshot).not.toBeNull();
    expect(result.ok).toBe(false);
    expect(result.snapshot?.today.workout.supersets[0].exercises[0].lines[0]).toBe("Details unavailable");
    expect(result.issues.some((issue) => issue.path.includes("lines"))).toBe(true);
  });

  it("rejects a full account number in last4 and still returns the account", () => {
    const broken = structuredClone(sample) as {
      money: { accounts: { last4: string | null }[] };
    };
    broken.money.accounts[0].last4 = "123456789";
    const result = parseSnapshot(broken);
    expect(result.snapshot?.money.accounts[0].last4).toBeNull();
    expect(result.issues.some((issue) => issue.path.endsWith("last4"))).toBe(true);
  });

  it("returns no snapshot when required sections are missing", () => {
    const result = parseSnapshot({ schemaVersion: 2, generatedAt: "2027-03-18T05:12:00-07:00" });
    expect(result.ok).toBe(false);
    expect(result.snapshot).toBeNull();
  });

  it("fails soft on invalid JSON text", () => {
    const result = parseSnapshotJson("{not json");
    expect(result.ok).toBe(false);
    expect(result.snapshot).toBeNull();
  });
});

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
    expect(result.snapshot?.config.chatUrl).toBe("");
    expect(result.snapshot?.money.accounts.every((account) => !account.last4 || /^\d{4}$/.test(account.last4))).toBe(true);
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
    const result = parseSnapshot({ schemaVersion: 1, generatedAt: "2027-01-01T06:38:00-08:00" });
    expect(result.ok).toBe(false);
    expect(result.snapshot).toBeNull();
  });

  it("fails soft on invalid JSON text", () => {
    const result = parseSnapshotJson("{not json");
    expect(result.ok).toBe(false);
    expect(result.snapshot).toBeNull();
  });
});

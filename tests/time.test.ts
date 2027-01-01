import { describe, expect, it } from "vitest";
import {
  classifyDayBlocks,
  isBlockDone,
  staleLevel,
  zonedClock,
} from "../src/time";
import type { ScheduleBlock } from "../src/types";

const day: ScheduleBlock[] = [
  { start: "06:00", end: null, label: "Wake" },
  { start: "06:15", end: "07:15", label: "Sample Strength" },
  { start: "07:15", end: "08:00", label: "Rest / free time" },
];

describe("America/Los_Angeles clock", () => {
  it("reads 6:10 AM Pacific on New Year's Day 2027", () => {
    const clock = zonedClock(new Date("2027-01-01T14:10:00.000Z"));
    expect(clock.date).toBe("2027-01-01");
    expect(clock.minutes).toBe(6 * 60 + 10);
  });

  it("keeps late evening Pacific on the same civil date", () => {
    const clock = zonedClock(new Date("2027-01-02T07:30:00.000Z"));
    expect(clock.date).toBe("2027-01-01");
    expect(clock.minutes).toBe(23 * 60 + 30);
  });
});

describe("schedule strike-through and highlight", () => {
  it("strikes Wake and marks the workout NEXT at 6:10 AM", () => {
    const clock = zonedClock(new Date("2027-01-01T14:10:00.000Z"));
    const blocks = classifyDayBlocks(day, "2027-01-01", clock);
    expect(blocks[0].phase).toBe("done");
    expect(blocks[1].phase).toBe("next");
    expect(blocks[2].phase).toBe("upcoming");
  });

  it("marks the in-progress workout as current at 6:30 AM", () => {
    const clock = zonedClock(new Date("2027-01-01T14:30:00.000Z"));
    const blocks = classifyDayBlocks(day, "2027-01-01", clock);
    expect(blocks[0].phase).toBe("done");
    expect(blocks[1].phase).toBe("current");
    expect(blocks[2].phase).toBe("upcoming");
  });

  it("strikes a finished workout after its end time", () => {
    const clock = zonedClock(new Date("2027-01-01T15:15:00.000Z"));
    expect(isBlockDone(day[1], clock.minutes, "2027-01-01", clock.date)).toBe(true);
    const blocks = classifyDayBlocks(day, "2027-01-01", clock);
    expect(blocks[1].phase).toBe("done");
    expect(blocks[2].phase).toBe("current");
  });

  it("does not strike future days", () => {
    const clock = zonedClock(new Date("2027-01-01T14:10:00.000Z"));
    const blocks = classifyDayBlocks(day, "2027-01-02", clock);
    expect(blocks.every((block) => block.phase !== "done")).toBe(true);
  });
});

describe("stale banners", () => {
  const generated = "2027-01-01T06:38:00-08:00";

  it("is fresh within 12 hours", () => {
    expect(staleLevel(generated, new Date("2027-01-01T20:00:00.000Z"))).toBe("fresh");
  });

  it("is aging after 12 hours", () => {
    expect(staleLevel(generated, new Date("2027-01-02T03:00:00.000Z"))).toBe("aging");
  });

  it("is stale after 24 hours", () => {
    expect(staleLevel(generated, new Date("2027-01-02T15:00:00.000Z"))).toBe("stale");
  });
});

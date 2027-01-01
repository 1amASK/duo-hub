import { describe, expect, it } from "vitest";
import {
  classifyDayBlocks,
  isBlockDone,
  staleLevel,
  zonedClock,
} from "../src/time";
import type { ScheduleBlock } from "../src/types";

const day: ScheduleBlock[] = [
  { start: "05:20", end: null, label: "Wake" },
  { start: "05:40", end: "06:25", label: "Sample Strength" },
  { start: "06:25", end: "07:10", label: "Breakfast" },
];

describe("America/Los_Angeles clock", () => {
  it("reads 6:10 AM Pacific on the sample demo morning", () => {
    const clock = zonedClock(new Date("2027-03-18T13:10:00.000Z"));
    expect(clock.date).toBe("2027-03-18");
    expect(clock.minutes).toBe(6 * 60 + 10);
  });

  it("keeps late evening Pacific on the same civil date", () => {
    const clock = zonedClock(new Date("2027-03-19T06:30:00.000Z"));
    expect(clock.date).toBe("2027-03-18");
    expect(clock.minutes).toBe(23 * 60 + 30);
  });
});

describe("schedule strike-through and highlight", () => {
  it("strikes Wake and marks Sample Strength as current at 6:10 AM", () => {
    const clock = zonedClock(new Date("2027-03-18T13:10:00.000Z"));
    const blocks = classifyDayBlocks(day, "2027-03-18", clock);
    expect(blocks[0].phase).toBe("done");
    expect(blocks[1].phase).toBe("current");
    expect(blocks[2].phase).toBe("upcoming");
  });

  it("marks the in-progress workout as current at 6:00 AM", () => {
    const clock = zonedClock(new Date("2027-03-18T13:00:00.000Z"));
    const blocks = classifyDayBlocks(day, "2027-03-18", clock);
    expect(blocks[0].phase).toBe("done");
    expect(blocks[1].phase).toBe("current");
    expect(blocks[2].phase).toBe("upcoming");
  });

  it("strikes a finished workout after its end time", () => {
    const clock = zonedClock(new Date("2027-03-18T13:25:00.000Z"));
    expect(isBlockDone(day[1], clock.minutes, "2027-03-18", clock.date)).toBe(true);
    const blocks = classifyDayBlocks(day, "2027-03-18", clock);
    expect(blocks[1].phase).toBe("done");
    expect(blocks[2].phase).toBe("current");
  });

  it("does not strike future days", () => {
    const clock = zonedClock(new Date("2027-03-18T13:10:00.000Z"));
    const blocks = classifyDayBlocks(day, "2027-03-19", clock);
    expect(blocks.every((block) => block.phase !== "done")).toBe(true);
  });
});

describe("stale banners", () => {
  const generated = "2027-03-18T05:12:00-07:00";

  it("is fresh within 12 hours", () => {
    expect(staleLevel(generated, new Date("2027-03-18T16:00:00.000Z"))).toBe("fresh");
  });

  it("is aging after 12 hours", () => {
    expect(staleLevel(generated, new Date("2027-03-19T01:00:00.000Z"))).toBe("aging");
  });

  it("is stale after 24 hours", () => {
    expect(staleLevel(generated, new Date("2027-03-19T13:00:00.000Z"))).toBe("stale");
  });
});

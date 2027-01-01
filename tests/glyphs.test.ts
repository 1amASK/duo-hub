import { describe, expect, it } from "vitest";
import { classifyMove, sectionTone } from "../src/glyphs";

describe("move glyphs", () => {
  it("maps sample moves without pictures to a move type", () => {
    expect(classifyMove("Sample march in place", "Warm-up")).toBe("walk");
    expect(classifyMove("Sample calf raise", "Warm-up")).toBe("calf");
    expect(classifyMove("Sample leg swing", "Warm-up")).toBe("swing");
    expect(classifyMove("Sample chest stretch", "Cool-down")).toBe("stretch");
    expect(classifyMove("Sample arm circles", "Warm-up")).toBe("mobility");
    expect(classifyMove("Sample jump rope", "Finisher")).toBe("rope");
  });

  it("tints glyphs by section", () => {
    expect(sectionTone("Warm-up")).toBe("warmup");
    expect(sectionTone("Cool-down")).toBe("cooldown");
    expect(sectionTone("Superset 1 · Push + Pull")).toBe("strength");
  });
});

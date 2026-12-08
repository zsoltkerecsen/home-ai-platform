import { describe, expect, it } from "vitest";
import { costUsd } from "../src/pricing.js";

describe("costUsd", () => {
  it("prices input, output and cache tokens per million", () => {
    const m = { input: 4, output: 20, cacheRead: 0.2 };
    const c = costUsd(m, { inputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000, outputTokens: 100_000 });
    // 4 + 0.2 + 4*1.25 + 2
    expect(c).toBeCloseTo(11.2, 6);
  });
  it("defaults cache read to a tenth of the input price", () => {
    expect(costUsd({ input: 1, output: 0 }, { inputTokens: 0, cacheReadTokens: 1_000_000, cacheWriteTokens: 0, outputTokens: 0 })).toBeCloseTo(0.1);
  });
});

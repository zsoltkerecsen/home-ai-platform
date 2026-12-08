import { describe, expect, it } from "vitest";
import { parseModelsFile } from "../src/config.js";
import { testConfig } from "./helpers.js";

describe("models.yaml", () => {
  it("the shipped file is valid", () => {
    const c = testConfig();
    expect(c.models.tiers.simple[0]).toBe("claude-haiku-5-5");
    expect(c.models.classifierModel).toBe("claude-haiku-5-5");
  });
  it("rejects a tier naming an unknown model", () => {
    const text = `models:\n  - {id: a, provider: mock, input: 1, output: 1}\ntiers:\n  simple: [a]\n  general: [a]\n  hard: [b]\n`;
    expect(() => parseModelsFile(text)).toThrow(/ismeretlen modell: b/);
  });
});

import { describe, expect, it } from "vitest";
import { modelMap } from "../src/chat.js";
import { candidates, extractFeatures, heuristicTier } from "../src/router.js";
import { testConfig } from "./helpers.js";

const tierFor = (text: string) => heuristicTier(extractFeatures({ model: "auto", messages: [{ role: "user", content: text }] })).tier;

describe("heuristic router", () => {
  it("sends short questions to the simple tier", () => expect(tierFor("Mennyi 2+2?")).toBe("simple"));
  it("sends hard-looking tasks to the hard tier", () => expect(tierFor("Bizonyítsd be, hogy végtelen sok prím van.")).toBe("hard"));
  it("sends code to at least the general tier", () => expect(tierFor("```js\nconst a = 1\n```")).toBe("general"));
  it("treats images as general", () => {
    const f = extractFeatures({ model: "auto", messages: [{ role: "user", content: [{ type: "text", text: "Mi ez?" }, { type: "image_url", image_url: { url: "data:image/png;base64,AA" } }] }] });
    expect(heuristicTier(f).tier).toBe("general");
  });
});

describe("candidates", () => {
  const c = testConfig();
  const models = modelMap(c);
  it("lists the tier in order", () => {
    expect(candidates(models, c.models.tiers, "hard", () => true).map((m) => m.id)).toEqual(["claude-opus-5-5", "gemini-3.1-pro-preview"]);
  });
  it("puts an explicit model first and keeps the tier as fallback", () => {
    expect(candidates(models, c.models.tiers, "general", () => true, "gemini-3.8-flash").map((m) => m.id)).toEqual(["gemini-3.8-flash", "claude-sonnet-5-5"]);
  });
  it("drops unavailable providers", () => {
    expect(candidates(models, c.models.tiers, "simple", (m) => m.provider === "google").map((m) => m.id)).toEqual(["gemini-3.5-flash-lite"]);
  });
});

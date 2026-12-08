import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentMonth } from "../src/admin.js";
import { PgStore } from "../src/store.js";

// Runs only against a throwaway database: TEST_DATABASE_URL=postgres://... npm test
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("PgStore", () => {
  const store = new PgStore(url ?? "");
  const tz = "Europe/Budapest";
  const user = `test-${Date.now()}`;

  beforeAll(async () => {
    await store.migrate();
  });
  afterAll(async () => {
    await store.close();
  });

  it("sums the current month's spend per user and per family", async () => {
    const before = await store.monthSpend(tz);
    const base = { userId: user, kind: "chat" as const, requestedModel: "auto", inputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 5, status: "ok" as const };
    await store.recordUsage({ ...base, model: "claude-haiku-5-5", provider: "anthropic", costUsd: 0.25 });
    await store.recordUsage({ ...base, model: "claude-opus-5-5", provider: "anthropic", costUsd: 1.5 });
    expect(await store.monthSpend(tz, user)).toBeCloseTo(1.75);
    expect((await store.monthSpend(tz)) - before).toBeCloseTo(1.75);
    const month = currentMonth(tz);
    const row = (await store.usageByUser(tz, month)).find((u) => u.userId === user);
    expect(row).toMatchObject({ calls: 2, outputTokens: 10 });
    expect((await store.events(tz, month)).some((e) => e.user_id === user)).toBe(true);
  });

  it("stores budgets and settings", async () => {
    await store.setBudget({ userId: user, email: "x@example.com", monthlyUsd: 5, mode: "block", allowedModels: ["claude-haiku-5-5"] });
    expect(await store.getBudget(user)).toMatchObject({ monthlyUsd: 5, mode: "block", allowedModels: ["claude-haiku-5-5"] });
    await store.setSetting("family_monthly_usd", 40);
    expect(await store.getSetting<number>("family_monthly_usd")).toBe(40);
  });
});

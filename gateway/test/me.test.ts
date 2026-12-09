import { describe, expect, it } from "vitest";
import { MockProvider } from "../src/providers/mock.js";
import { ThoughtSplitter } from "../src/providers/openaiCompat.js";
import type { Delta } from "../src/providers/types.js";
import { buildServer } from "../src/server.js";
import { MemoryStore, testConfig } from "./helpers.js";

const auth = { authorization: "Bearer gw-key", "x-user-id": "u1" };

function setup(overrides = {}) {
  const store = new MemoryStore();
  const app = buildServer({ config: testConfig(overrides), store, providers: new Map([["mock", new MockProvider()]]) });
  return { store, app };
}

describe("member view", () => {
  it("logs the answered message id and returns the conversation's calls with the real model", async () => {
    const { app } = setup();
    await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { ...auth, "x-conversation-id": "c1", "x-message-id": "m1" },
      payload: { model: "auto", messages: [{ role: "user", content: "Hi" }] },
    });
    // Another member's call in the same conversation id must not show up.
    await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { ...auth, "x-user-id": "u2", "x-conversation-id": "c1", "x-message-id": "m9" },
      payload: { model: "auto", messages: [{ role: "user", content: "Hi" }] },
    });
    const res = await app.inject({ method: "GET", url: "/v1/me/usage?conversationId=c1", headers: auth });
    expect(res.statusCode).toBe(200);
    const calls = res.json().calls;
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ messageId: "m1", requestedModel: "auto", model: "claude-haiku-5-5", modelLabel: "Claude Haiku 5.5" });
    expect(calls[0].outputTokens).toBeGreaterThan(0);
  });

  it("ignores an unresolved message id placeholder", async () => {
    const { app, store } = setup();
    await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { ...auth, "x-message-id": "{{LIBRECHAT_BODY_MESSAGEID}}" },
      payload: { model: "auto", messages: [{ role: "user", content: "Hi" }] },
    });
    expect(store.events_[0]!.messageId).toBeUndefined();
  });

  it("reports the smaller of the member's and the family's remaining budget", async () => {
    const { app, store } = setup({ defaultUserMonthlyUsd: 10, familyMonthlyUsd: 50 });
    await store.recordUsage({ userId: "u1", kind: "chat", requestedModel: "auto", inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, costUsd: 4, status: "ok" });
    await store.recordUsage({ userId: "u2", kind: "chat", requestedModel: "auto", inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, costUsd: 44, status: "ok" });
    const res = await app.inject({ method: "GET", url: "/v1/me/budget", headers: auth });
    expect(res.json()).toMatchObject({ state: "ok", userSpendUsd: 4, userLimitUsd: 10, familyLimitUsd: 50, remainingUsd: 2 });
    expect(res.json().remainingShare).toBeCloseTo(2 / 50);
  });

  it("says when the budget is used up, and has no remaining figure without limits", async () => {
    const { app, store } = setup({ defaultUserMonthlyUsd: 1 });
    await store.recordUsage({ userId: "u1", kind: "chat", requestedModel: "auto", inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, costUsd: 1.5, status: "ok" });
    const used = (await app.inject({ method: "GET", url: "/v1/me/budget", headers: auth })).json();
    expect(used).toMatchObject({ state: "downgrade", remainingUsd: 0, remainingShare: 0 });

    const free = (await setup().app.inject({ method: "GET", url: "/v1/me/budget", headers: auth })).json();
    expect(free).toMatchObject({ state: "ok", remainingUsd: null, userLimitUsd: null });
  });

  it("needs the gateway key and a user id", async () => {
    const { app } = setup();
    expect((await app.inject({ method: "GET", url: "/v1/me/budget" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/v1/me/budget", headers: { authorization: "Bearer gw-key" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/v1/me/usage", headers: auth })).statusCode).toBe(400);
  });

  it("streams the thinking as reasoning_content before the answer", async () => {
    const { app } = setup();
    const res = await app.inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: auth,
      payload: { model: "auto", stream: true, messages: [{ role: "user", content: "Hi" }] },
    });
    const chunks = res.body.split("\n\n").filter((l) => l.startsWith("data: {")).map((l) => JSON.parse(l.slice(6)));
    const first = chunks.findIndex((c) => c.choices[0]?.delta?.reasoning_content);
    const text = chunks.findIndex((c) => c.choices[0]?.delta?.content);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(text);
  });
});

describe("Gemini thought tags", () => {
  const run = (pieces: string[]) => {
    const out: Delta[] = [];
    const s = new ThoughtSplitter();
    for (const p of pieces) s.push(p, (d) => out.push(d));
    s.flush((d) => out.push(d));
    const join = (t: Delta["type"]) => out.filter((d) => d.type === t).map((d) => ("text" in d ? d.text : "")).join("");
    return { reasoning: join("reasoning"), text: join("text") };
  };

  it("separates thoughts from the answer, even when a tag is split between chunks", () => {
    expect(run(["<thou", "ght>Let me think</tho", "ught>The answer", " is 4."])).toEqual({ reasoning: "Let me think", text: "The answer is 4." });
  });

  it("passes plain text through, including a lone '<'", () => {
    expect(run(["2 <", " 3 and 5 > 4"])).toEqual({ reasoning: "", text: "2 < 3 and 5 > 4" });
  });
});

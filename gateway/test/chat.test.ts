import { describe, expect, it } from "vitest";
import { collectCompletion, runChat, type Deps } from "../src/chat.js";
import { MockProvider } from "../src/providers/mock.js";
import type { ChatChunk, Provider } from "../src/providers/types.js";
import { RetryableProviderError } from "../src/providers/types.js";
import { MemoryStore, testConfig } from "./helpers.js";

function deps(over: Partial<Deps> = {}): Deps & { store: MemoryStore } {
  return { config: testConfig(), store: new MemoryStore(), providers: new Map([["mock", new MockProvider()]]), ...over } as Deps & {
    store: MemoryStore;
  };
}

async function run(d: Deps, content: string, model = "auto", userId = "u1") {
  const chunks: ChatChunk[] = [];
  await runChat(d, { model, messages: [{ role: "user", content }] }, { userId, userEmail: "u1@example.com" }, (c) => chunks.push(c));
  return collectCompletion(chunks);
}

describe("runChat", () => {
  it("routes auto to the cheapest tier for a short question and logs usage", async () => {
    const d = deps();
    const res = await run(d, "Szia!");
    expect(res.model).toBe("claude-haiku-5-5");
    expect(res.choices[0]!.message.content).toContain("You asked: Szia!");
    expect(d.store.events_).toHaveLength(1);
    expect(d.store.events_[0]).toMatchObject({ userId: "u1", kind: "chat", tier: "simple", status: "ok" });
    expect(d.store.events_[0]!.costUsd).toBeGreaterThan(0);
    expect(res.usage?.total_tokens).toBeGreaterThan(0);
  });

  it("logs LibreChat's conversation title request as a title, not a chat", async () => {
    const d = deps();
    const prompt =
      "Provide a concise, 5-word-or-less title for the conversation, using title case conventions. Only return the title itself.\n\nConversation:\nUser: Hi\nAI: Hello";
    await run(d, prompt, "claude-haiku-5-5");
    expect(d.store.events_.map((e) => e.kind)).toEqual(["title"]);
  });

  it("never answers a title request with a warning (it would become the conversation's name)", async () => {
    const d = deps();
    await d.store.setBudget({ userId: "u1", monthlyUsd: 0, mode: "block", allowedModels: null });
    const res = await run(d, "Provide a concise, 5-word-or-less title for the conversation.\n\nConversation:\nUser: Hi", "claude-haiku-5-5");
    expect(res.choices[0]!.message.content).toBeNull();
    expect(d.store.events_[0]).toMatchObject({ kind: "title", status: "blocked" });
  });

  it("logs a stopped answer with estimated tokens and cost, and does not try another model", async () => {
    const ac = new AbortController();
    const calls: string[] = [];
    const stoppable = (name: string): Provider => ({
      name,
      chat: async (_req, opts, onDelta) => {
        calls.push(name);
        onDelta({ type: "text", text: "x".repeat(400) });
        ac.abort();
        throw Object.assign(new Error("Request was aborted."), { name: "AbortError" });
      },
    });
    const d = deps({
      config: testConfig({ mockProvider: false }),
      providers: new Map<string, Provider>([["anthropic", stoppable("anthropic")], ["google", stoppable("google")]]),
    });
    await runChat(d, { model: "auto", messages: [{ role: "user", content: "Szia!" }] }, { userId: "u1", signal: ac.signal }, () => {});
    expect(calls).toEqual(["anthropic"]);
    expect(d.store.events_).toHaveLength(1);
    expect(d.store.events_[0]).toMatchObject({ status: "stopped", outputTokens: 100 });
    expect(d.store.events_[0]!.costUsd).toBeGreaterThan(0);
  });

  it("honours an explicitly chosen model", async () => {
    const res = await run(deps(), "Szia!", "claude-opus-5-5");
    expect(res.model).toBe("claude-opus-5-5");
  });

  it("falls back to the next provider when the first is overloaded", async () => {
    const failing: Provider = {
      name: "anthropic",
      chat: async () => {
        throw new RetryableProviderError("overloaded", 529);
      },
    };
    const d = deps({ config: testConfig({ mockProvider: false }), providers: new Map<string, Provider>([["anthropic", failing], ["google", new MockProvider()]]) });
    const res = await run(d, "Szia!");
    expect(res.model).toBe("gemini-3.5-flash-lite");
    expect(d.store.events_.map((e) => e.status)).toEqual(["error", "ok"]);
    expect(d.store.events_[1]!.routeReason).toContain("fallback");
  });

  it("downgrades to the cheap tier when the user's budget is used up", async () => {
    const d = deps();
    await d.store.setBudget({ userId: "u1", monthlyUsd: 0, mode: null, allowedModels: null });
    const res = await run(d, "Bizonyítsd be a Fermat-tételt", "claude-opus-5-5");
    expect(res.model).toBe("claude-haiku-5-5");
    expect(d.store.events_[0]!.status).toBe("downgraded");
  });

  it("blocks when the user's mode is block", async () => {
    const d = deps();
    await d.store.setBudget({ userId: "u1", monthlyUsd: 0, mode: "block", allowedModels: null });
    const res = await run(d, "Szia!");
    expect(res.choices[0]!.message.content).toContain("budget");
    expect(d.store.events_[0]!.status).toBe("blocked");
  });

  it("downgrades everyone when the family budget is used up", async () => {
    const d = deps({ config: testConfig({ familyMonthlyUsd: 0 }) });
    const res = await run(d, "Bizonyítsd be a Fermat-tételt", "auto", "u2");
    expect(res.model).toBe("claude-haiku-5-5");
  });

  it("restricts to allowed models", async () => {
    const d = deps();
    await d.store.setBudget({ userId: "kid", monthlyUsd: null, mode: null, allowedModels: ["claude-haiku-5-5"] });
    const res = await run(d, "Szia!", "claude-opus-5-5", "kid");
    expect(res.model).toBe("claude-haiku-5-5");
    const hard = await run(d, "Bizonyítsd be, hogy végtelen sok prím van.", "auto", "kid");
    expect(hard.choices[0]!.message.content).toContain("no model is available");
  });
});

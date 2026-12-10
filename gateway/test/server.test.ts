import { describe, expect, it } from "vitest";
import { MockProvider } from "../src/providers/mock.js";
import type { Provider } from "../src/providers/types.js";
import { buildServer } from "../src/server.js";
import { MemoryStore, testConfig } from "./helpers.js";

const app = () => buildServer({ config: testConfig(), store: new MemoryStore(), providers: new Map([["mock", new MockProvider()]]) });
const auth = { authorization: "Bearer gw-key", "x-user-id": "u1" };

describe("HTTP API", () => {
  it("reports its version in the health check, without a key", async () => {
    const before = process.env.HOMEAI_VERSION;
    try {
      process.env.HOMEAI_VERSION = "1.0.42";
      expect((await app().inject({ method: "GET", url: "/healthz" })).json()).toEqual({ ok: true, version: "1.0.42" });
      delete process.env.HOMEAI_VERSION;
      expect((await app().inject({ method: "GET", url: "/healthz" })).json()).toEqual({ ok: true, version: "dev" });
    } finally {
      if (before === undefined) delete process.env.HOMEAI_VERSION;
      else process.env.HOMEAI_VERSION = before;
    }
  });

  it("rejects a wrong key", async () => {
    const res = await app().inject({ method: "GET", url: "/v1/models", headers: { authorization: "Bearer nope" } });
    expect(res.statusCode).toBe(401);
  });

  it("lists auto plus the configured models", async () => {
    const res = await app().inject({ method: "GET", url: "/v1/models", headers: auth });
    expect(res.json().data.map((m: { id: string }) => m.id)).toContain("auto");
  });

  it("requires a user id", async () => {
    const res = await app().inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: { authorization: "Bearer gw-key", "x-user-id": "{{LIBRECHAT_USER_ID}}" },
      payload: { model: "auto", messages: [{ role: "user", content: "Szia" }] },
    });
    expect(res.statusCode).toBe(400);
  });

  it("answers without streaming", async () => {
    const res = await app().inject({ method: "POST", url: "/v1/chat/completions", headers: auth, payload: { model: "auto", messages: [{ role: "user", content: "Szia" }] } });
    expect(res.statusCode).toBe(200);
    expect(res.json().object).toBe("chat.completion");
  });

  it("streams server-sent events ending in [DONE], with usage when asked", async () => {
    const res = await app().inject({
      method: "POST",
      url: "/v1/chat/completions",
      headers: auth,
      payload: { model: "auto", stream: true, stream_options: { include_usage: true }, messages: [{ role: "user", content: "Szia" }] },
    });
    const events = res.body.trim().split("\n\n").map((l) => l.replace(/^data: /, ""));
    expect(events.at(-1)).toBe("[DONE]");
    const parsed = events.slice(0, -1).map((e) => JSON.parse(e));
    expect(parsed[0].choices[0].delta.role).toBe("assistant");
    expect(parsed.at(-1).usage.total_tokens).toBeGreaterThan(0);
  });

  it("protects the admin API", async () => {
    const a = app();
    expect((await a.inject({ method: "GET", url: "/admin/api/summary" })).statusCode).toBe(401);
    const ok = await a.inject({ method: "GET", url: "/admin/api/summary", headers: { authorization: "Bearer admin-token" } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().month).toMatch(/^\d{4}-\d{2}$/);
  });
});

describe("client disconnect handling", () => {
  // A provider that takes a moment and reports whether the gateway aborted it.
  const slow = (seen: { aborted?: boolean }): Provider => ({
    name: "mock",
    chat: async (_req, opts, onDelta) => {
      await new Promise((r) => setTimeout(r, 50));
      seen.aborted = opts.signal?.aborted ?? false;
      onDelta({ type: "text", text: "ok" });
      return { model: opts.model.id, finishReason: "stop", usage: { inputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 1 } };
    },
  });

  for (const stream of [false, true]) {
    it(`does not abort the provider call once the request body is read (stream: ${stream})`, async () => {
      const seen: { aborted?: boolean } = {};
      const server = buildServer({ config: testConfig(), store: new MemoryStore(), providers: new Map([["mock", slow(seen)]]) });
      await server.listen({ port: 0, host: "127.0.0.1" });
      const { port } = server.server.address() as { port: number };
      const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: "POST",
        headers: { ...auth, "content-type": "application/json" },
        body: JSON.stringify({ model: "auto", stream, messages: [{ role: "user", content: "Szia" }] }),
      });
      const text = await res.text();
      await server.close();
      expect(seen.aborted).toBe(false);
      expect(text).toContain("ok");
    });
  }
});

describe("real client disconnect", () => {
  it("aborts the provider call when the client goes away mid-answer", async () => {
    const seen: { aborted?: boolean } = {};
    const provider: Provider = {
      name: "mock",
      chat: async (_req, opts, onDelta) => {
        onDelta({ type: "text", text: "first" });
        await new Promise((r) => setTimeout(r, 300));
        seen.aborted = opts.signal?.aborted ?? false;
        return { model: opts.model.id, finishReason: "stop", usage: { inputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 1 } };
      },
    };
    const server = buildServer({ config: testConfig(), store: new MemoryStore(), providers: new Map([["mock", provider]]) });
    await server.listen({ port: 0, host: "127.0.0.1" });
    const { port } = server.server.address() as { port: number };
    const ac = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ model: "auto", stream: true, messages: [{ role: "user", content: "Szia" }] }),
      signal: ac.signal,
    });
    await res.body!.getReader().read();
    ac.abort();
    await new Promise((r) => setTimeout(r, 400));
    await server.close();
    expect(seen.aborted).toBe(true);
  });
});

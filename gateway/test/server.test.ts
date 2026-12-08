import { describe, expect, it } from "vitest";
import { MockProvider } from "../src/providers/mock.js";
import { buildServer } from "../src/server.js";
import { MemoryStore, testConfig } from "./helpers.js";

const app = () => buildServer({ config: testConfig(), store: new MemoryStore(), providers: new Map([["mock", new MockProvider()]]) });
const auth = { authorization: "Bearer gw-key", "x-user-id": "u1" };

describe("HTTP API", () => {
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

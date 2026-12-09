import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OpenAICompatProvider } from "../src/providers/openaiCompat.js";
import type { Delta } from "../src/providers/types.js";
import { testConfig } from "./helpers.js";

// A tiny OpenAI-compatible server: rejects Google's thought settings when asked to, like a model
// that does not take them, and otherwise streams a <thought> block and an answer.
const bodies: any[] = [];
let rejectThoughts = false;
const server = http.createServer((req, res) => {
  let data = "";
  req.on("data", (c) => (data += c));
  req.on("end", () => {
    const body = JSON.parse(data);
    bodies.push(body);
    if (rejectThoughts && body.extra_body) {
      res.writeHead(400, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "thinking_config not supported" } }));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (d: unknown) => res.write(`data: ${JSON.stringify(d)}\n\n`);
    const base = { id: "x", object: "chat.completion.chunk", created: 0, model: body.model };
    const text = body.extra_body ? "<thought>Hmm.</thought>Four." : "Four.";
    for (const c of [text.slice(0, 7), text.slice(7)]) send({ ...base, choices: [{ index: 0, delta: { content: c }, finish_reason: null }] });
    send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    send({ ...base, choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
    res.end("data: [DONE]\n\n");
  });
});

let url = "";
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const model = testConfig().models.models.find((m) => m.id === "gemini-3.8-flash")!;

async function run(name: string) {
  const out: Delta[] = [];
  const p = new OpenAICompatProvider(name, "k", url);
  const result = await p.chat({ model: model.id, messages: [{ role: "user", content: "2+2?" }] }, { model, effort: "medium", maxTokens: 100 }, (d) => out.push(d));
  const join = (t: string) => out.filter((d) => d.type === t).map((d) => ("text" in d ? d.text : "")).join("");
  return { result, reasoning: join("reasoning"), text: join("text"), body: bodies.at(-1) };
}

describe("OpenAI-compatible provider", () => {
  it("asks Gemini for thought summaries and shows them as thinking", async () => {
    rejectThoughts = false;
    const r = await run("google");
    expect(r.body.extra_body).toEqual({ google: { thinking_config: { thinking_level: "medium", include_thoughts: true } } });
    expect(r.body.reasoning_effort).toBeUndefined();
    expect(r).toMatchObject({ reasoning: "Hmm.", text: "Four." });
    expect(r.result.usage.outputTokens).toBe(5);
  });

  it("answers without thinking when the model rejects the thought settings", async () => {
    rejectThoughts = true;
    const before = bodies.length;
    const r = await run("google");
    expect(bodies.length - before).toBe(2);
    expect(r.body.reasoning_effort).toBe("medium");
    expect(r.body.extra_body).toBeUndefined();
    expect(r.text).toBe("Four.");
  });

  it("keeps reasoning_effort for OpenAI", async () => {
    rejectThoughts = false;
    const r = await run("openai");
    expect(r.body.reasoning_effort).toBe("medium");
    expect(r.body.extra_body).toBeUndefined();
  });
});

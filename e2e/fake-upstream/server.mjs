// Fake Anthropic + Gemini (OpenAI-compatible) API for the end-to-end test.
// The gateway's real provider code (official SDKs, streaming, usage) talks to this server
// instead of the real APIs, so the whole chain can be tested without keys or cost.
//
// Behaviour, controlled by markers in the latest user message:
//   [hard]      the classifier answers tier "hard" (otherwise "simple")
//   [overload]  every Anthropic call answers 529 overloaded, so the gateway must fall back to Gemini
//   [slow]      the answer streams slowly (about 3 s)
// Every reply text is "FAKE <model>: <latest user text>", preceded by a thought summary
// "Fake thinking of <model>." (Claude: a thinking block; Gemini: <thought> tags in the content, when asked for).
// GET /_log returns every request seen (path, model, stream, whether the client went away early).
// POST /_reset clears the log.
import http from "node:http";

const PORT = Number(process.env.PORT ?? 9000);
const log = [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function lastUserText(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    if (typeof m.content === "string") return m.content;
    return (m.content ?? [])
      .filter((p) => p.type === "text")
      .map((p) => p.text)
      .join(" ");
  }
  return "";
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Splits text into a few chunks so the client really receives a stream. */
function chunks(text) {
  const out = [];
  for (let i = 0; i < text.length; i += 12) out.push(text.slice(i, i + 12));
  return out;
}

/** LibreChat's conversation-title request gets a fixed title; everything else is echoed. */
function replyText(model, user) {
  if (/^\s*Provide a concise, \d+-word-or-less title/.test(user)) return "Fake title";
  return `FAKE ${model}: ${user}`;
}

async function anthropic(req, res, body, entry) {
  // SDK 1.x sends the API key as "Authorization: Bearer"; older ones as "x-api-key".
  if (!req.headers["x-api-key"] && !req.headers.authorization) return json(res, 401, { type: "error", error: { type: "authentication_error", message: "no key" } });
  const user = lastUserText(body.messages ?? []);
  // The router's classifier: a non-streaming call with a JSON schema output format.
  if (!body.stream) {
    entry.kind = "classifier";
    const tier = /\[hard\]/i.test(user) ? "hard" : "simple";
    return json(res, 200, {
      id: "msg_fake_cls",
      type: "message",
      role: "assistant",
      model: body.model,
      content: [{ type: "text", text: JSON.stringify({ tier, reason: "fake classifier" }) }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 120, output_tokens: 12, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    });
  }
  entry.kind = "chat";
  if (/\[overload\]/i.test(user)) {
    entry.status = 529;
    return json(res, 529, { type: "error", error: { type: "overloaded_error", message: "Overloaded (fake)" } });
  }
  const text = replyText(body.model, user);
  const delay = /\[slow\]/i.test(user) ? 250 : 15;
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
  send("message_start", {
    message: {
      id: "msg_fake",
      type: "message",
      role: "assistant",
      model: body.model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 200, cache_creation_input_tokens: 0 },
    },
  });
  send("content_block_start", { index: 0, content_block: { type: "thinking", thinking: "", signature: "" } });
  send("content_block_delta", { index: 0, delta: { type: "thinking_delta", thinking: `Fake thinking of ${body.model}.` } });
  send("content_block_delta", { index: 0, delta: { type: "signature_delta", signature: "fake-signature" } });
  send("content_block_stop", { index: 0 });
  send("content_block_start", { index: 1, content_block: { type: "text", text: "" } });
  for (const c of chunks(text)) {
    if (entry.aborted) return;
    send("content_block_delta", { index: 1, delta: { type: "text_delta", text: c } });
    await sleep(delay);
  }
  send("content_block_stop", { index: 1 });
  send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 500 } });
  send("message_stop", {});
  res.end();
}

async function openaiCompat(req, res, body, entry) {
  if (!req.headers.authorization) return json(res, 401, { error: { message: "no key" } });
  entry.kind = "chat";
  const user = lastUserText(body.messages ?? []);
  const text = replyText(body.model, user);
  const delay = /\[slow\]/i.test(user) ? 250 : 15;
  const base = { id: "chatcmpl-fake", object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: body.model };
  if (!body.stream) {
    return json(res, 200, {
      ...base,
      object: "chat.completion",
      choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 },
    });
  }
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const send = (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  send({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }] });
  entry.thoughts = body.extra_body?.google?.thinking_config?.include_thoughts === true;
  const thought = entry.thoughts ? `<thought>Fake thinking of ${body.model}.</thought>` : "";
  for (const c of chunks(thought + text)) {
    if (entry.aborted) return;
    send({ ...base, choices: [{ index: 0, delta: { content: c }, finish_reason: null }] });
    await sleep(delay);
  }
  send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
  if (body.stream_options?.include_usage) {
    send({ ...base, choices: [], usage: { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500 } });
  }
  res.write("data: [DONE]\n\n");
  res.end();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (req.method === "GET" && url.pathname === "/_log") return json(res, 200, log);
  if (req.method === "POST" && url.pathname === "/_reset") {
    log.length = 0;
    return json(res, 200, { ok: true });
  }
  if (req.method === "GET" && url.pathname === "/healthz") return json(res, 200, { ok: true });

  let body;
  try {
    body = await readBody(req);
  } catch {
    return json(res, 400, { error: { message: "bad json" } });
  }
  const entry = {
    at: new Date().toISOString(),
    path: url.pathname,
    model: body.model,
    stream: !!body.stream,
    user: lastUserText(body.messages ?? []).slice(0, 200),
    status: 200,
    aborted: false,
    headers: Object.keys(req.headers).sort(),
    // Attached images, in either protocol: Anthropic "image" blocks or OpenAI "image_url" parts.
    images: (body.messages ?? [])
      .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
      .filter((p) => p.type === "image" || p.type === "image_url").length,
  };
  log.push(entry);
  // The client went away before the answer was complete.
  res.on("close", () => {
    if (!res.writableFinished) entry.aborted = true;
  });

  if (req.method === "POST" && url.pathname === "/v1/messages") return anthropic(req, res, body, entry);
  if (req.method === "POST" && url.pathname.endsWith("/chat/completions")) return openaiCompat(req, res, body, entry);
  entry.status = 404;
  json(res, 404, { error: { message: `fake upstream: no route ${req.method} ${url.pathname}` } });
});

server.listen(PORT, "0.0.0.0", () => console.log(`fake upstream on :${PORT}`));

import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { registerAdmin } from "./admin.js";
import { bearer, safeEqual } from "./auth.js";
import { budgetStatus } from "./budget.js";
import { AUTO_MODEL, collectCompletion, runChat, type Deps } from "./chat.js";
import type { ChatChunk, ChatRequest } from "./providers/types.js";

function header(req: FastifyRequest, name: string): string | undefined {
  const v = req.headers[name];
  const s = Array.isArray(v) ? v[0] : v;
  // An unresolved LibreChat placeholder means the value is unknown.
  return s && !s.includes("{{") ? s : undefined;
}

export function buildServer(deps: Deps): FastifyInstance {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" }, bodyLimit: 50 * 1024 * 1024 });
  deps.log ??= app.log;

  app.get("/healthz", async () => ({ ok: true, version: process.env.HOMEAI_VERSION || "dev" }));

  app.register(async (api) => {
    api.addHook("onRequest", async (req, reply) => {
      if (!safeEqual(bearer(req), deps.config.gatewayApiKey)) {
        return reply.code(401).send({ error: { message: "invalid api key", type: "authentication_error" } });
      }
    });

    api.get("/v1/models", async () => {
      const created = 0;
      return {
        object: "list",
        data: [
          { id: AUTO_MODEL, object: "model", created, owned_by: "home-ai-gateway" },
          ...deps.config.models.models.map((m) => ({ id: m.id, object: "model", created, owned_by: m.provider })),
        ],
      };
    });

    // The member's own view (LibreChat asks on the member's behalf, with their id in x-user-id).
    api.get("/v1/me/budget", async (req, reply) => {
      const userId = header(req, "x-user-id");
      if (!userId) return reply.code(400).send({ error: { message: "x-user-id header is required" } });
      return budgetStatus(deps.store, deps.config, userId);
    });

    api.get("/v1/me/usage", async (req, reply) => {
      const userId = header(req, "x-user-id");
      const conversationId = (req.query as { conversationId?: string }).conversationId;
      if (!userId || !conversationId) {
        return reply.code(400).send({ error: { message: "x-user-id header and conversationId are required" } });
      }
      const models = new Map(deps.config.models.models.map((m) => [m.id, m.label ?? m.id]));
      const rows = await deps.store.conversationUsage(userId, conversationId);
      return { calls: rows.map((r) => ({ ...r, modelLabel: r.model ? (models.get(r.model) ?? r.model) : null })) };
    });

    api.post("/v1/chat/completions", async (req, reply) => {
      const body = req.body as ChatRequest;
      if (!body || typeof body.model !== "string" || !Array.isArray(body.messages)) {
        return reply.code(400).send({ error: { message: "model and messages are required", type: "invalid_request_error" } });
      }
      const userId = header(req, "x-user-id");
      if (!userId) {
        return reply.code(400).send({ error: { message: "x-user-id header is required", type: "invalid_request_error" } });
      }
      const abort = new AbortController();
      // Abort the provider call only when the client goes away before the answer is complete.
      // (The request stream's own "close" fires as soon as the body is read, so it cannot be used.)
      reply.raw.on("close", () => {
        if (!reply.raw.writableFinished) abort.abort();
      });
      const ctx = {
        userId,
        userEmail: header(req, "x-user-email"),
        conversationId: header(req, "x-conversation-id"),
        messageId: header(req, "x-message-id"),
        signal: abort.signal,
      };

      if (body.stream) {
        const wantUsage = body.stream_options?.include_usage === true;
        reply.hijack();
        reply.raw.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        const write = (c: ChatChunk) => {
          if (c.choices.length === 0 && !wantUsage) return;
          reply.raw.write(`data: ${JSON.stringify(c)}\n\n`);
        };
        try {
          await runChat(deps, body, ctx, write);
        } catch (err) {
          req.log.error({ err }, "chat failed mid-stream");
          reply.raw.write(`data: ${JSON.stringify({ error: { message: "upstream error", type: "server_error" } })}\n\n`);
        }
        reply.raw.end("data: [DONE]\n\n");
        return;
      }

      const chunks: ChatChunk[] = [];
      await runChat(deps, body, ctx, (c) => chunks.push(c));
      return collectCompletion(chunks);
    });
  });

  registerAdmin(app, deps);
  return app;
}

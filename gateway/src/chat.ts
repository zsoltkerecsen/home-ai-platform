import { randomUUID } from "node:crypto";
import type { AppConfig, ModelDef, Tier } from "./config.js";
import { checkBudget } from "./budget.js";
import { costUsd, emptyUsage } from "./pricing.js";
import type { Classifier } from "./router.js";
import { candidates, extractFeatures, heuristicTier, tierOfModel } from "./router.js";
import type { CallResult, ChatChunk, ChatRequest, Delta, FinishReason, Provider } from "./providers/types.js";
import { RetryableProviderError } from "./providers/types.js";
import type { Store } from "./store.js";

export const AUTO_MODEL = "auto";

export interface Deps {
  config: AppConfig;
  store: Store;
  providers: Map<string, Provider>;
  classifier?: Classifier;
  log?: { warn(obj: unknown, msg?: string): void };
}

export interface RequestContext {
  userId: string;
  userEmail?: string;
  conversationId?: string;
  signal?: AbortSignal;
}

/** Receives OpenAI-format chunks as they are produced. */
export type ChunkSink = (chunk: ChatChunk) => void;

export function modelMap(config: AppConfig): Map<string, ModelDef> {
  return new Map(config.models.models.map((m) => [m.id, m]));
}

function providerFor(deps: Deps, m: ModelDef): Provider | undefined {
  if (deps.config.mockProvider) return deps.providers.get("mock");
  return deps.providers.get(m.provider);
}

export function blockedMessage(reason: string): string {
  return `⚠️ I can't answer this right now: ${reason}. Ask the family admin if you need more budget.`;
}

/**
 * Runs one chat completion: budget check, routing, provider call with fallback, usage log.
 * Everything the client should see is pushed to `sink` as OpenAI chunks.
 */
export async function runChat(deps: Deps, req: ChatRequest, ctx: RequestContext, sink: ChunkSink): Promise<void> {
  const started = Date.now();
  const { config, store } = deps;
  const models = modelMap(config);
  const id = `chatcmpl-${randomUUID()}`;
  const created = Math.floor(started / 1000);
  let displayModel = req.model;
  let sentRole = false;

  const emit = (delta: ChatChunk["choices"][number]["delta"], finish: FinishReason | null = null) => {
    if (!sentRole) {
      delta = { role: "assistant", ...delta };
      sentRole = true;
    }
    sink({ id, object: "chat.completion.chunk", created, model: displayModel, choices: [{ index: 0, delta, finish_reason: finish, logprobs: null }] });
  };
  const emitUsage = (u: ReturnType<typeof emptyUsage>) => {
    const prompt = u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
    sink({
      id,
      object: "chat.completion.chunk",
      created,
      model: displayModel,
      choices: [],
      usage: {
        prompt_tokens: prompt,
        completion_tokens: u.outputTokens,
        total_tokens: prompt + u.outputTokens,
        prompt_tokens_details: { cached_tokens: u.cacheReadTokens },
      },
    });
  };

  const base = {
    userId: ctx.userId,
    userEmail: ctx.userEmail,
    conversationId: ctx.conversationId,
    requestedModel: req.model,
  };

  const decision = await checkBudget(store, config, ctx.userId);
  if (decision.action === "block") {
    emit({ content: blockedMessage(decision.reason ?? "the budget is used up") });
    emit({}, "stop");
    emitUsage(emptyUsage());
    await store.recordUsage({ ...base, kind: "chat", ...emptyUsage(), costUsd: 0, status: "blocked", routeReason: decision.reason });
    return;
  }

  const allowed = decision.allowedModels;
  const isAllowed = (m: ModelDef) => !allowed || allowed.includes(m.id);
  let explicit = req.model !== AUTO_MODEL && models.has(req.model) ? req.model : undefined;
  if (explicit && !isAllowed(models.get(explicit)!)) explicit = undefined;

  let tier: Tier;
  let reason: string;
  if (decision.action === "downgrade") {
    tier = "simple";
    reason = `cheap model: ${decision.reason}`;
    if (explicit && !config.models.tiers.simple.includes(explicit)) explicit = undefined;
  } else if (explicit) {
    tier = tierOfModel(config.models.tiers, explicit);
    reason = "chosen by the user";
  } else {
    const features = extractFeatures(req);
    const c = deps.classifier && !config.mockProvider ? await deps.classifier(features) : heuristicTier(features);
    tier = c.tier;
    reason = c.reason;
    if (c.classifierUsage) {
      const cm = c.classifierUsage.model;
      await store.recordUsage({
        ...base,
        kind: "router",
        provider: cm.provider,
        model: cm.id,
        tier,
        routeReason: "classification",
        ...c.classifierUsage.usage,
        costUsd: costUsd(cm, c.classifierUsage.usage),
        status: "ok",
      });
    }
  }

  const list = candidates(models, config.models.tiers, tier, (m) => isAllowed(m) && !!providerFor(deps, m), explicit);
  if (list.length === 0) {
    const msg = "no model is available that you are allowed to use";
    emit({ content: blockedMessage(msg) });
    emit({}, "stop");
    emitUsage(emptyUsage());
    await store.recordUsage({ ...base, kind: "chat", tier, ...emptyUsage(), costUsd: 0, status: "blocked", routeReason: msg });
    return;
  }

  const effort = config.models.effort[tier];
  const maxTokens = Math.min(
    (req as { max_completion_tokens?: number }).max_completion_tokens ?? req.max_tokens ?? config.defaultMaxTokens,
    config.defaultMaxTokens,
  );
  const status = decision.action === "downgrade" ? "downgraded" : "ok";
  const errors: string[] = [];

  for (const model of list) {
    const provider = providerFor(deps, model)!;
    displayModel = model.id;
    let result: CallResult;
    const onDelta = (d: Delta) => {
      switch (d.type) {
        case "text":
          return emit({ content: d.text });
        case "reasoning":
          return emit({ reasoning_content: d.text } as ChatChunk["choices"][number]["delta"]);
        case "tool_call_start":
          return emit({ tool_calls: [{ index: d.index, id: d.id, type: "function", function: { name: d.name, arguments: "" } }] });
        case "tool_call_args":
          return emit({ tool_calls: [{ index: d.index, function: { arguments: d.args } }] });
      }
    };
    try {
      result = await provider.chat(req, { model, effort, maxTokens, signal: ctx.signal }, onDelta);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await store.recordUsage({
        ...base,
        kind: "chat",
        provider: model.provider,
        model: model.id,
        tier,
        routeReason: reason,
        ...emptyUsage(),
        costUsd: 0,
        status: "error",
        error: message.slice(0, 500),
        latencyMs: Date.now() - started,
      });
      // The client went away: nobody is waiting for a fallback answer.
      if (ctx.signal?.aborted) return;
      if (err instanceof RetryableProviderError) {
        errors.push(`${model.id}: ${message}`);
        deps.log?.warn({ model: model.id, err: message }, "provider failed, trying next");
        continue;
      }
      if (!sentRole) {
        emit({ content: `⚠️ The model call failed (${model.id}): ${message}` });
        emit({}, "stop");
        emitUsage(emptyUsage());
        return;
      }
      throw err;
    }

    // Price by the model that answered (a server-side refusal fallback can change it).
    const priced = models.get(result.model) ?? model;
    await store.recordUsage({
      ...base,
      kind: "chat",
      provider: model.provider,
      model: result.model,
      tier,
      routeReason: errors.length ? `${reason}; fallback after: ${errors.join(" | ")}` : reason,
      ...result.usage,
      costUsd: costUsd(priced, result.usage),
      status,
      latencyMs: Date.now() - started,
    });
    emit({}, result.finishReason);
    emitUsage(result.usage);
    return;
  }

  emit({ content: `⚠️ No model could answer right now. Please try again in a minute. (${errors.join(" | ")})` });
  emit({}, "stop");
  emitUsage(emptyUsage());
}

/** Folds streamed chunks into a non-streaming chat.completion response. */
export function collectCompletion(chunks: ChatChunk[]) {
  let content = "";
  let reasoning = "";
  let finish: string | null = null;
  const tools = new Map<number, { id: string; type: "function"; function: { name: string; arguments: string } }>();
  let usage: ChatChunk["usage"] | undefined;
  for (const c of chunks) {
    if (c.usage) usage = c.usage;
    const ch = c.choices[0];
    if (!ch) continue;
    const d = ch.delta as ChatChunk["choices"][number]["delta"] & { reasoning_content?: string };
    if (d.content) content += d.content;
    if (d.reasoning_content) reasoning += d.reasoning_content;
    for (const tc of d.tool_calls ?? []) {
      const cur = tools.get(tc.index) ?? { id: "", type: "function" as const, function: { name: "", arguments: "" } };
      if (tc.id) cur.id = tc.id;
      if (tc.function?.name) cur.function.name = tc.function.name;
      if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
      tools.set(tc.index, cur);
    }
    if (ch.finish_reason) finish = ch.finish_reason;
  }
  const first = chunks[0];
  return {
    id: first?.id ?? `chatcmpl-${randomUUID()}`,
    object: "chat.completion" as const,
    created: first?.created ?? Math.floor(Date.now() / 1000),
    model: chunks[chunks.length - 1]?.model ?? "",
    choices: [
      {
        index: 0,
        message: {
          role: "assistant" as const,
          content: content || null,
          ...(reasoning ? { reasoning_content: reasoning } : {}),
          ...(tools.size ? { tool_calls: [...tools.entries()].sort(([a], [b]) => a - b).map(([, v]) => v) } : {}),
        },
        finish_reason: finish ?? "stop",
        logprobs: null,
      },
    ],
    usage,
  };
}

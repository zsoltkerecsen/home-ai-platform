import Anthropic from "@anthropic-ai/sdk";
import type { ModelDef, Tier } from "./config.js";
import { TIERS } from "./config.js";
import type { TokenUsage } from "./pricing.js";
import type { ChatMessage, ChatRequest } from "./providers/types.js";

export interface Classification {
  tier: Tier;
  reason: string;
  /** Usage of the classifier call itself, when one was made. */
  classifierUsage?: { model: ModelDef; usage: TokenUsage };
}

export interface RequestFeatures {
  lastUserText: string;
  totalChars: number;
  hasImage: boolean;
  hasCode: boolean;
  hasTools: boolean;
}

export function extractFeatures(req: ChatRequest): RequestFeatures {
  const msgs = req.messages as ChatMessage[];
  let totalChars = 0;
  let hasImage = false;
  let lastUserText = "";
  for (const m of msgs) {
    const c = m.content;
    if (typeof c === "string") {
      totalChars += c.length;
      if (m.role === "user") lastUserText = c;
    } else if (Array.isArray(c)) {
      let text = "";
      for (const p of c as Array<{ type: string; text?: string }>) {
        if (p.type === "text" && p.text) text += p.text;
        if (p.type === "image_url" || p.type === "file") hasImage = true;
      }
      totalChars += text.length;
      if (m.role === "user") lastUserText = text;
    }
  }
  return {
    lastUserText,
    totalChars,
    hasImage,
    hasCode: /```|\bfunction\b|\bclass\s+\w+|\bdef\s+\w+\(|=>/.test(lastUserText),
    hasTools: (req.tools?.length ?? 0) > 0,
  };
}

const HARD_HINTS =
  /(bizonyíts|levezet|elemezd részletesen|architektúr|refaktor|algoritmus|optimaliz|debug|hibakeres|stratégi|prove|derive|in depth|step[- ]by[- ]step|lépésről lépésre|tervezd meg)/i;

/** Cheap, offline first guess. Used alone when no classifier model is reachable. */
export function heuristicTier(f: RequestFeatures): Classification {
  if (HARD_HINTS.test(f.lastUserText) || f.lastUserText.length > 6000) {
    return { tier: "hard", reason: "heurisztika: nehéz feladatra utaló kérés" };
  }
  if (f.hasImage || f.hasCode || f.hasTools || f.totalChars > 20000) {
    return { tier: "general", reason: "heurisztika: kép, kód, eszköz vagy hosszú előzmény" };
  }
  if (f.lastUserText.length <= 280) {
    return { tier: "simple", reason: "heurisztika: rövid, egyszerű kérdés" };
  }
  return { tier: "general", reason: "heurisztika: általános kérés" };
}

const CLASSIFIER_SYSTEM = `You route chat requests to a model tier. Answer with JSON only.
- "simple": greetings, short factual questions, definitions, translations of a sentence, recipes, quick everyday help.
- "general": writing, summarising, explaining, ordinary coding, planning, image description, most multi-paragraph tasks.
- "hard": proofs, complex multi-step reasoning, large or tricky code, deep analysis, long-document synthesis, high-stakes advice.
Pick the cheapest tier that will answer well.`;

const CLASSIFIER_SCHEMA = {
  type: "object",
  properties: {
    tier: { type: "string", enum: [...TIERS] },
    reason: { type: "string" },
  },
  required: ["tier", "reason"],
  additionalProperties: false,
} as const;

export type Classifier = (f: RequestFeatures) => Promise<Classification>;

/** Builds a classifier that asks a small Claude model, falling back to the heuristic on any error. */
export function claudeClassifier(apiKey: string, model: ModelDef): Classifier {
  const client = new Anthropic({ apiKey, maxRetries: 1, timeout: 15_000 });
  return async (f) => {
    const guess = heuristicTier(f);
    const excerpt = f.lastUserText.length > 3000 ? `${f.lastUserText.slice(0, 3000)} …` : f.lastUserText;
    const context = `Conversation length: ${f.totalChars} chars. Image attached: ${f.hasImage}. Tools available: ${f.hasTools}.`;
    try {
      const res = await client.messages.create({
        model: model.providerModel ?? model.id,
        max_tokens: 1024,
        system: CLASSIFIER_SYSTEM,
        output_config: { effort: "low", format: { type: "json_schema", schema: CLASSIFIER_SCHEMA } },
        messages: [{ role: "user", content: `${context}\n\nLatest user message:\n<<<\n${excerpt}\n>>>` }],
      });
      const usage: TokenUsage = {
        inputTokens: res.usage.input_tokens,
        cacheReadTokens: res.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: res.usage.cache_creation_input_tokens ?? 0,
        outputTokens: res.usage.output_tokens,
      };
      if (res.stop_reason === "refusal") return { ...guess, classifierUsage: { model, usage } };
      const text = res.content.find((b) => b.type === "text");
      const parsed = JSON.parse(text && text.type === "text" ? text.text : "{}") as { tier?: string; reason?: string };
      const tier = TIERS.find((t) => t === parsed.tier);
      if (!tier) return { ...guess, classifierUsage: { model, usage } };
      // An attached image or code never goes to the smallest tier.
      const floored = tier === "simple" && (f.hasImage || f.hasCode) ? "general" : tier;
      return { tier: floored, reason: `besoroló: ${parsed.reason ?? ""}`.trim(), classifierUsage: { model, usage } };
    } catch {
      return guess;
    }
  };
}

/** The ordered candidate list for a request: the requested model or tier first, then fallbacks. */
export function candidates(
  models: Map<string, ModelDef>,
  tiers: Record<Tier, string[]>,
  tier: Tier,
  available: (m: ModelDef) => boolean,
  explicitModel?: string,
): ModelDef[] {
  const ids = explicitModel ? [explicitModel, ...tiers[tier].filter((id) => id !== explicitModel)] : tiers[tier];
  return ids.map((id) => models.get(id)).filter((m): m is ModelDef => !!m && available(m));
}

export function tierOfModel(tiers: Record<Tier, string[]>, id: string): Tier {
  return TIERS.find((t) => tiers[t].includes(id)) ?? "general";
}

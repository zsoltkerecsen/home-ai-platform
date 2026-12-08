import Anthropic from "@anthropic-ai/sdk";
import type { CallOptions, CallResult, ChatMessage, ChatRequest, Delta, FinishReason, Provider } from "./types.js";
import { RetryableProviderError } from "./types.js";

type BetaMessageParam = Anthropic.Beta.BetaMessageParam;
type BetaContentBlockParam = Anthropic.Beta.BetaContentBlockParam;
type BetaTool = Anthropic.Beta.BetaTool;

export interface TranslatedRequest {
  system?: string;
  messages: BetaMessageParam[];
  tools?: BetaTool[];
  toolChoice?: Anthropic.Beta.BetaToolChoice;
  stopSequences?: string[];
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((p) => (p && typeof p === "object" && "text" in p && typeof p.text === "string" ? p.text : ""))
      .join("");
  }
  return "";
}

const DATA_URL = /^data:([^;,]+);base64,(.*)$/s;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

function userPart(part: unknown): BetaContentBlockParam | null {
  if (!part || typeof part !== "object" || !("type" in part)) return null;
  const p = part as Record<string, any>;
  switch (p.type) {
    case "text":
      return p.text ? { type: "text", text: String(p.text) } : null;
    case "image_url": {
      const url: string = p.image_url?.url ?? "";
      const m = DATA_URL.exec(url);
      if (m) {
        const mediaType = m[1]!;
        if (!IMAGE_TYPES.has(mediaType)) return { type: "text", text: `[nem támogatott képformátum: ${mediaType}]` };
        return {
          type: "image",
          source: { type: "base64", media_type: mediaType as "image/png", data: m[2]! },
        };
      }
      return url ? { type: "image", source: { type: "url", url } } : null;
    }
    case "file": {
      const data: string = p.file?.file_data ?? "";
      const m = DATA_URL.exec(data);
      if (m && m[1] === "application/pdf") {
        return { type: "document", source: { type: "base64", media_type: "application/pdf", data: m[2]! } };
      }
      return null;
    }
    default:
      return null;
  }
}

/** Converts an OpenAI chat request into the pieces of an Anthropic Messages request. */
export function translateRequest(req: ChatRequest): TranslatedRequest {
  const systemParts: string[] = [];
  const out: BetaMessageParam[] = [];

  const push = (role: "user" | "assistant", blocks: BetaContentBlockParam[]) => {
    if (blocks.length === 0) return;
    const last = out[out.length - 1];
    if (last && last.role === role && Array.isArray(last.content)) {
      (last.content as BetaContentBlockParam[]).push(...blocks);
    } else {
      out.push({ role, content: blocks });
    }
  };

  for (const msg of req.messages as ChatMessage[]) {
    switch (msg.role) {
      case "system":
      case "developer": {
        const t = textOf(msg.content);
        if (t) systemParts.push(t);
        break;
      }
      case "user": {
        const blocks =
          typeof msg.content === "string"
            ? msg.content
              ? [{ type: "text", text: msg.content } as BetaContentBlockParam]
              : []
            : (msg.content.map(userPart).filter(Boolean) as BetaContentBlockParam[]);
        push("user", blocks);
        break;
      }
      case "assistant": {
        const blocks: BetaContentBlockParam[] = [];
        const t = textOf(msg.content);
        if (t) blocks.push({ type: "text", text: t });
        for (const call of msg.tool_calls ?? []) {
          if (call.type !== "function") continue;
          let input: unknown = {};
          try {
            input = call.function.arguments ? JSON.parse(call.function.arguments) : {};
          } catch {
            input = { _raw: call.function.arguments };
          }
          blocks.push({ type: "tool_use", id: call.id, name: call.function.name, input });
        }
        push("assistant", blocks);
        break;
      }
      case "tool": {
        push("user", [{ type: "tool_result", tool_use_id: msg.tool_call_id, content: textOf(msg.content) }]);
        break;
      }
      default:
        break;
    }
  }

  // The Messages API needs the conversation to start with a user turn.
  if (out.length === 0 || out[0]!.role !== "user") {
    out.unshift({ role: "user", content: [{ type: "text", text: "…" }] });
  }

  const tools: BetaTool[] | undefined = req.tools
    ?.filter((t) => t.type === "function")
    .map((t) => {
      const fn = (t as { function: { name: string; description?: string; parameters?: Record<string, unknown> } }).function;
      return {
        name: fn.name,
        description: fn.description,
        input_schema: (fn.parameters as BetaTool["input_schema"]) ?? { type: "object", properties: {} },
      };
    });

  // Forced tool choice is rejected by the 5.5 models; "auto" with the tool list is the safe mapping.
  let toolChoice: Anthropic.Beta.BetaToolChoice | undefined;
  if (tools?.length) toolChoice = req.tool_choice === "none" ? { type: "none" } : { type: "auto" };

  const stop = req.stop == null ? undefined : Array.isArray(req.stop) ? req.stop : [req.stop];

  return {
    system: systemParts.length ? systemParts.join("\n\n") : undefined,
    messages: out,
    tools: tools?.length ? tools : undefined,
    toolChoice,
    stopSequences: stop?.length ? stop : undefined,
  };
}

export function mapStopReason(reason: string | null | undefined): FinishReason {
  switch (reason) {
    case "max_tokens":
      return "length";
    case "tool_use":
      return "tool_calls";
    case "refusal":
      return "content_filter";
    default:
      return "stop";
  }
}

export class AnthropicProvider implements Provider {
  readonly name = "anthropic";
  private client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey });
  }

  async chat(req: ChatRequest, opts: CallOptions, onDelta: (d: Delta) => void): Promise<CallResult> {
    const t = translateRequest(req);
    const useFallback = opts.model.refusalFallback === true;
    const params: Anthropic.Beta.MessageCreateParamsStreaming = {
      model: opts.model.providerModel ?? opts.model.id,
      max_tokens: opts.maxTokens,
      messages: t.messages,
      system: t.system,
      tools: t.tools,
      tool_choice: t.toolChoice,
      stop_sequences: t.stopSequences,
      thinking: { type: "adaptive", display: "summarized" },
      output_config: { effort: opts.effort },
      // Automatic prompt caching of the longest stable prefix (project instructions, history).
      cache_control: { type: "ephemeral" },
      stream: true,
      ...(useFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    };

    const toolIndex = new Map<number, number>();
    let nextTool = 0;
    let started = false;
    try {
      const stream = this.client.beta.messages.stream(params, { signal: opts.signal });
      for await (const event of stream) {
        if (event.type === "content_block_start" && event.content_block.type === "tool_use") {
          const idx = nextTool++;
          toolIndex.set(event.index, idx);
          started = true;
          onDelta({ type: "tool_call_start", index: idx, id: event.content_block.id, name: event.content_block.name });
        } else if (event.type === "content_block_delta") {
          const d = event.delta;
          if (d.type === "text_delta" && d.text) {
            started = true;
            onDelta({ type: "text", text: d.text });
          } else if (d.type === "thinking_delta" && d.thinking) {
            started = true;
            onDelta({ type: "reasoning", text: d.thinking });
          } else if (d.type === "input_json_delta" && d.partial_json) {
            const idx = toolIndex.get(event.index);
            if (idx !== undefined) onDelta({ type: "tool_call_args", index: idx, args: d.partial_json });
          }
        }
      }
      const final = await stream.finalMessage();
      const u = final.usage;
      return {
        model: final.model,
        finishReason: mapStopReason(final.stop_reason),
        usage: {
          inputTokens: u.input_tokens,
          cacheReadTokens: u.cache_read_input_tokens ?? 0,
          cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
          outputTokens: u.output_tokens,
        },
      };
    } catch (err) {
      if (!started && err instanceof Anthropic.APIError) {
        const status = err.status ?? 0;
        // Rate limits, overload and server errors: another model may still answer.
        if (status === 429 || status === 529 || status >= 500 || status === 0) {
          throw new RetryableProviderError(`anthropic ${status}: ${err.message}`, status);
        }
      }
      if (!started && err instanceof Anthropic.APIConnectionError) {
        throw new RetryableProviderError(`anthropic connection: ${err.message}`);
      }
      throw err;
    }
  }
}

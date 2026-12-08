import type OpenAI from "openai";
import type { Effort, ModelDef } from "../config.js";
import type { TokenUsage } from "../pricing.js";

export type ChatRequest = OpenAI.Chat.Completions.ChatCompletionCreateParams;
export type ChatChunk = OpenAI.Chat.Completions.ChatCompletionChunk;
export type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

export type FinishReason = "stop" | "length" | "tool_calls" | "content_filter";

/** What a provider emits while streaming, in provider-neutral form. */
export type Delta =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "tool_call_start"; index: number; id: string; name: string }
  | { type: "tool_call_args"; index: number; args: string };

export interface CallResult {
  /** The model that actually answered (may differ after a server-side fallback). */
  model: string;
  finishReason: FinishReason;
  usage: TokenUsage;
}

export interface CallOptions {
  model: ModelDef;
  effort: Effort;
  maxTokens: number;
  signal?: AbortSignal;
}

export interface Provider {
  readonly name: string;
  /** Streams one completion. Throws before the first delta when the provider rejects the call. */
  chat(req: ChatRequest, opts: CallOptions, onDelta: (d: Delta) => void): Promise<CallResult>;
}

/** Raised by a provider for errors where trying another model makes sense. */
export class RetryableProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

import OpenAI from "openai";
import type { CallOptions, CallResult, ChatRequest, Delta, FinishReason, Provider } from "./types.js";
import { RetryableProviderError } from "./types.js";

/**
 * Providers that speak the OpenAI Chat Completions protocol: OpenAI itself and
 * Gemini through its OpenAI-compatible endpoint.
 */
export class OpenAICompatProvider implements Provider {
  private client: OpenAI;

  constructor(
    readonly name: string,
    apiKey: string,
    baseURL?: string,
  ) {
    this.client = new OpenAI({ apiKey, baseURL });
  }

  async chat(req: ChatRequest, opts: CallOptions, onDelta: (d: Delta) => void): Promise<CallResult> {
    const { stream: _s, stream_options: _so, temperature: _t, top_p: _p, user: _u, ...rest } = req as ChatRequest & {
      user?: string;
    };
    let started = false;
    try {
      const stream = await this.client.chat.completions.create(
        {
          ...rest,
          model: opts.model.providerModel ?? opts.model.id,
          max_completion_tokens: opts.maxTokens,
          max_tokens: undefined,
          reasoning_effort: opts.effort,
          stream: true,
          stream_options: { include_usage: true },
        },
        { signal: opts.signal },
      );
      let finish: FinishReason = "stop";
      let usage: OpenAI.CompletionUsage | undefined;
      let model = opts.model.id;
      for await (const chunk of stream) {
        if (chunk.usage) usage = chunk.usage;
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        const d = choice.delta as typeof choice.delta & { reasoning_content?: string; reasoning?: string };
        const reasoning = d.reasoning_content ?? d.reasoning;
        if (reasoning) {
          started = true;
          onDelta({ type: "reasoning", text: reasoning });
        }
        if (d.content) {
          started = true;
          onDelta({ type: "text", text: d.content });
        }
        for (const tc of d.tool_calls ?? []) {
          started = true;
          if (tc.id && tc.function?.name) {
            onDelta({ type: "tool_call_start", index: tc.index, id: tc.id, name: tc.function.name });
          }
          if (tc.function?.arguments) onDelta({ type: "tool_call_args", index: tc.index, args: tc.function.arguments });
        }
        if (choice.finish_reason) {
          finish = choice.finish_reason === "function_call" ? "tool_calls" : choice.finish_reason;
        }
      }
      const cached = usage?.prompt_tokens_details?.cached_tokens ?? 0;
      return {
        model,
        finishReason: finish,
        usage: {
          inputTokens: Math.max(0, (usage?.prompt_tokens ?? 0) - cached),
          cacheReadTokens: cached,
          cacheWriteTokens: 0,
          outputTokens: usage?.completion_tokens ?? 0,
        },
      };
    } catch (err) {
      if (!started && err instanceof OpenAI.APIError) {
        const status = err.status ?? 0;
        if (status === 429 || status >= 500 || status === 0) {
          throw new RetryableProviderError(`${this.name} ${status}: ${err.message}`, status);
        }
      }
      if (!started && err instanceof OpenAI.APIConnectionError) {
        throw new RetryableProviderError(`${this.name} connection: ${err.message}`);
      }
      throw err;
    }
  }
}

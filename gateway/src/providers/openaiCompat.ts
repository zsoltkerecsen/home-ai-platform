import OpenAI from "openai";
import type { CallOptions, CallResult, ChatRequest, Delta, FinishReason, Provider } from "./types.js";
import { RetryableProviderError } from "./types.js";

const OPEN = "<thought>";
const CLOSE = "</thought>";

/**
 * Splits streamed content into thought summaries and answer text. Gemini's OpenAI-compatible
 * endpoint returns thought summaries inside the content, wrapped in <thought> tags,
 * and a tag can be cut in half between two chunks.
 */
export class ThoughtSplitter {
  private buf = "";
  private inThought = false;

  push(text: string, out: (d: Delta) => void) {
    this.buf += text;
    for (;;) {
      const tag = this.inThought ? CLOSE : OPEN;
      const at = this.buf.indexOf(tag);
      if (at >= 0) {
        this.emit(this.buf.slice(0, at), out);
        this.buf = this.buf.slice(at + tag.length);
        this.inThought = !this.inThought;
        continue;
      }
      // Keep a possible half tag at the end for the next chunk.
      let keep = 0;
      for (let n = Math.min(tag.length - 1, this.buf.length); n > 0; n--) {
        if (tag.startsWith(this.buf.slice(-n))) {
          keep = n;
          break;
        }
      }
      this.emit(this.buf.slice(0, this.buf.length - keep), out);
      this.buf = this.buf.slice(this.buf.length - keep);
      return;
    }
  }

  flush(out: (d: Delta) => void) {
    this.emit(this.buf, out);
    this.buf = "";
  }

  private emit(text: string, out: (d: Delta) => void) {
    if (text) out({ type: this.inThought ? "reasoning" : "text", text });
  }
}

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
    const base = {
      ...rest,
      model: opts.model.providerModel ?? opts.model.id,
      max_completion_tokens: opts.maxTokens,
      max_tokens: undefined,
      stream: true as const,
      stream_options: { include_usage: true },
    };
    // Gemini shows its thought summaries only when asked, and then the thinking level must go in
    // the same Google-specific block (it cannot be combined with reasoning_effort).
    const withThoughts = this.name === "google";
    const params = withThoughts
      ? { ...base, extra_body: { google: { thinking_config: { thinking_level: opts.effort, include_thoughts: true } } } }
      : { ...base, reasoning_effort: opts.effort };
    const split = new ThoughtSplitter();
    const out = (d: Delta) => {
      started = true;
      onDelta(d);
    };
    try {
      let stream;
      try {
        stream = await this.client.chat.completions.create(params as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming, {
          signal: opts.signal,
        });
      } catch (err) {
        // If this model does not take the thought settings, answer without showing the thinking.
        if (!(withThoughts && err instanceof OpenAI.BadRequestError)) throw err;
        stream = await this.client.chat.completions.create({ ...base, reasoning_effort: opts.effort }, { signal: opts.signal });
      }
      let finish: FinishReason = "stop";
      let usage: OpenAI.CompletionUsage | undefined;
      let model = opts.model.id;
      for await (const chunk of stream) {
        if (chunk.usage) usage = chunk.usage;
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        const d = choice.delta as typeof choice.delta & { reasoning_content?: string; reasoning?: string };
        const reasoning = d.reasoning_content ?? d.reasoning;
        if (reasoning) out({ type: "reasoning", text: reasoning });
        if (d.content) split.push(d.content, out);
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
      split.flush(out);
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

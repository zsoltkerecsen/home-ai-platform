import type { CallOptions, CallResult, ChatMessage, ChatRequest, Delta, Provider } from "./types.js";
import { RetryableProviderError } from "./types.js";

/**
 * Offline provider for local runs and tests: echoes the last user message.
 * A message containing "[fail]" makes it fail like an overloaded provider.
 */
export class MockProvider implements Provider {
  readonly name = "mock";

  async chat(req: ChatRequest, opts: CallOptions, onDelta: (d: Delta) => void): Promise<CallResult> {
    const msgs = req.messages as ChatMessage[];
    const last = [...msgs].reverse().find((m) => m.role === "user");
    const text = typeof last?.content === "string" ? last.content : JSON.stringify(last?.content ?? "");
    if (text.includes("[fail]")) throw new RetryableProviderError("mock overloaded", 529);
    const answer = `(${opts.model.id}, ${opts.effort}) You asked: ${text}`;
    onDelta({ type: "reasoning", text: `The member asked something; answering with ${opts.model.id}.` });
    for (const piece of answer.match(/.{1,12}/gs) ?? []) onDelta({ type: "text", text: piece });
    const inputChars = msgs.reduce((n, m) => n + JSON.stringify(m.content ?? "").length, 0);
    return {
      model: opts.model.id,
      finishReason: "stop",
      usage: {
        inputTokens: Math.ceil(inputChars / 4),
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: Math.ceil(answer.length / 4),
      },
    };
  }
}

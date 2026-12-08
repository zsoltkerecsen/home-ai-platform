import type { ModelDef } from "./config.js";

export interface TokenUsage {
  /** Input tokens billed at the full rate (not read from or written to cache). */
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
}

export const emptyUsage = (): TokenUsage => ({
  inputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
});

/** Cost in USD of one call, from per-million-token list prices. */
export function costUsd(model: Pick<ModelDef, "input" | "output" | "cacheRead" | "cacheWrite">, u: TokenUsage): number {
  const cacheRead = model.cacheRead ?? model.input * 0.1;
  const cacheWrite = model.cacheWrite ?? model.input * 1.25;
  const total =
    u.inputTokens * model.input +
    u.cacheReadTokens * cacheRead +
    u.cacheWriteTokens * cacheWrite +
    u.outputTokens * model.output;
  return Math.round((total / 1_000_000) * 1e6) / 1e6;
}

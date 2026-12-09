import { memo } from 'react';
import { formatTokens, formatUsd, useHomeAiUsage } from './api';

/** Under an answer: which model wrote it and how many tokens it took. */
function AnswerInfo({ messageId, conversationId }: { messageId: string; conversationId: string | null }) {
  const { data } = useHomeAiUsage(conversationId);
  const call = data?.calls.find((c) => c.messageId === messageId && c.status !== 'error');
  if (!call) {
    return null;
  }
  const input = call.inputTokens + call.cacheReadTokens + call.cacheWriteTokens;
  const parts = [
    call.modelLabel ?? call.model ?? call.requestedModel,
    call.requestedModel === 'auto' ? 'picked by Auto' : null,
    call.status === 'downgraded' ? 'cheaper model (budget used up)' : null,
    call.status === 'stopped' ? 'stopped, tokens estimated' : null,
    `${formatTokens(input)} in · ${formatTokens(call.outputTokens)} out tokens`,
    formatUsd(call.costUsd),
  ].filter(Boolean);
  const detail =
    `Input ${formatTokens(call.inputTokens)}` +
    (call.cacheReadTokens ? `, from cache ${formatTokens(call.cacheReadTokens)}` : '') +
    (call.cacheWriteTokens ? `, written to cache ${formatTokens(call.cacheWriteTokens)}` : '') +
    ` · output ${formatTokens(call.outputTokens)} (thinking included)`;

  return (
    <div
      data-testid="homeai-answer-info"
      data-model={call.model ?? ''}
      title={detail}
      className="text-text-secondary mt-1 text-xs"
    >
      {parts.join(' · ')}
    </div>
  );
}

export default memo(AnswerInfo);

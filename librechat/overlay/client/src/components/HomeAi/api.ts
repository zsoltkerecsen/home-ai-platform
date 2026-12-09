/**
 * Home AI: data from the family gateway, read through LibreChat's /api/homeai route.
 * The gateway logs every model call; these hooks show the member their own part of it.
 */
import { useEffect, useRef } from 'react';
import { request } from 'librechat-data-provider';
import { useIsSubmitting } from '@librechat/chat/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export type HomeAiBudget = {
  state: 'ok' | 'downgrade' | 'block';
  reason: string | null;
  userSpendUsd: number;
  userLimitUsd: number | null;
  familySpendUsd: number;
  familyLimitUsd: number | null;
  remainingUsd: number | null;
  remainingShare: number | null;
};

export type HomeAiCall = {
  messageId: string | null;
  requestedModel: string;
  model: string | null;
  modelLabel: string | null;
  tier: string | null;
  status: string;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  costUsd: number;
  ts: string;
};

const BUDGET_KEY = ['homeai', 'budget'];
const usageKey = (conversationId: string) => ['homeai', 'usage', conversationId];

/** Conversation ids that have no saved conversation behind them yet. */
export function isSavedConversation(id?: string | null): id is string {
  return !!id && id !== 'new' && id !== 'pending' && !id.startsWith('_');
}

export function useHomeAiBudget() {
  return useQuery<HomeAiBudget>(BUDGET_KEY, () => request.get('/api/homeai/budget'), {
    staleTime: 30_000,
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
}

export function useHomeAiUsage(conversationId?: string | null) {
  const enabled = isSavedConversation(conversationId);
  return useQuery<{ calls: HomeAiCall[] }>(
    usageKey(conversationId ?? ''),
    () => request.get(`/api/homeai/usage?conversationId=${encodeURIComponent(conversationId ?? '')}`),
    { enabled, staleTime: 60_000, refetchOnWindowFocus: false, retry: 1 },
  );
}

/** The model that answered last in the conversation (what Auto picked). */
export function useLastAnswerModel(conversationId?: string | null): string | null {
  const { data } = useHomeAiUsage(conversationId);
  const calls = data?.calls ?? [];
  for (let i = calls.length - 1; i >= 0; i--) {
    if (calls[i].modelLabel && calls[i].status !== 'error') return calls[i].modelLabel;
  }
  return null;
}

/**
 * Refreshes the budget and the usage lines once an answer has finished. The gateway writes its
 * log when the model stream ends, a moment before LibreChat saves the message, so ask twice.
 * Mount once (the header does).
 */
export function useRefreshAfterAnswer() {
  const queryClient = useQueryClient();
  const isSubmitting = useIsSubmitting(0);
  const was = useRef(isSubmitting);
  useEffect(() => {
    if (was.current && !isSubmitting) {
      const refresh = () => {
        queryClient.invalidateQueries(BUDGET_KEY);
        queryClient.invalidateQueries(['homeai', 'usage']);
      };
      refresh();
      const t = setTimeout(refresh, 1500);
      was.current = isSubmitting;
      return () => clearTimeout(t);
    }
    was.current = isSubmitting;
  }, [isSubmitting, queryClient]);
}

export function useCreateInvite() {
  return useMutation<{ email: string; token: string; expiresInDays: number }, unknown, string>(
    (email: string) => request.post('/api/homeai/invites', { email }),
  );
}

export function errorMessage(err: unknown): string {
  const e = err as { response?: { data?: { message?: string } }; message?: string };
  return e?.response?.data?.message ?? e?.message ?? 'Something went wrong.';
}

const tokenFormat = new Intl.NumberFormat('en-US');
export const formatTokens = (n: number) => tokenFormat.format(Math.round(n));

export function formatUsd(n: number): string {
  if (n === 0) return '$0';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

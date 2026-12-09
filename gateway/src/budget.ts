import type { Store } from "./store.js";

export interface BudgetPolicy {
  timezone: string;
  defaultUserMonthlyUsd: number | null;
  familyMonthlyUsd: number | null;
  overBudgetMode: "downgrade" | "block";
}

export interface BudgetDecision {
  action: "ok" | "downgrade" | "block";
  reason?: string;
  userSpend: number;
  userLimit: number | null;
  familySpend: number;
  familyLimit: number | null;
  allowedModels: string[] | null;
}

export const FAMILY_LIMIT_KEY = "family_monthly_usd";

export async function familyLimit(store: Store, policy: BudgetPolicy): Promise<number | null> {
  const stored = await store.getSetting<number | null>(FAMILY_LIMIT_KEY);
  return stored === null ? policy.familyMonthlyUsd : stored;
}

/**
 * Checks the user's and the family's monthly spend against their limits.
 * The family limit always downgrades (everyone keeps the cheap model, as in the spec);
 * the user's own limit follows the user's mode, else the global one.
 */
export async function checkBudget(store: Store, policy: BudgetPolicy, userId: string): Promise<BudgetDecision> {
  const [budget, userSpend, familySpend, famLimit] = await Promise.all([
    store.getBudget(userId),
    store.monthSpend(policy.timezone, userId),
    store.monthSpend(policy.timezone),
    familyLimit(store, policy),
  ]);
  const userLimit = budget?.monthlyUsd ?? policy.defaultUserMonthlyUsd;
  const base = {
    userSpend,
    userLimit,
    familySpend,
    familyLimit: famLimit,
    allowedModels: budget?.allowedModels ?? null,
  };
  if (userLimit !== null && userSpend >= userLimit) {
    const mode = budget?.mode ?? policy.overBudgetMode;
    return {
      ...base,
      action: mode,
      reason: `your monthly budget is used up (${userSpend.toFixed(2)} / ${userLimit.toFixed(2)} USD)`,
    };
  }
  if (famLimit !== null && familySpend >= famLimit) {
    return {
      ...base,
      action: "downgrade",
      reason: `the family monthly budget is used up (${familySpend.toFixed(2)} / ${famLimit.toFixed(2)} USD)`,
    };
  }
  return { ...base, action: "ok" };
}

/** What a member sees about their own month: spend, limits and what is left. */
export interface BudgetStatus {
  state: BudgetDecision["action"];
  reason: string | null;
  userSpendUsd: number;
  userLimitUsd: number | null;
  familySpendUsd: number;
  familyLimitUsd: number | null;
  /** The smaller of the member's and the family's remaining budget; null when neither has a limit. */
  remainingUsd: number | null;
  /** remainingUsd as a share of the limit it comes from (0..1); null without a limit. */
  remainingShare: number | null;
}

export async function budgetStatus(store: Store, policy: BudgetPolicy, userId: string): Promise<BudgetStatus> {
  const d = await checkBudget(store, policy, userId);
  const left: Array<{ rest: number; limit: number }> = [];
  if (d.userLimit !== null) left.push({ rest: Math.max(0, d.userLimit - d.userSpend), limit: d.userLimit });
  if (d.familyLimit !== null) left.push({ rest: Math.max(0, d.familyLimit - d.familySpend), limit: d.familyLimit });
  const tightest = left.sort((a, b) => a.rest - b.rest)[0];
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  return {
    state: d.action,
    reason: d.reason ?? null,
    userSpendUsd: round(d.userSpend),
    userLimitUsd: d.userLimit,
    familySpendUsd: round(d.familySpend),
    familyLimitUsd: d.familyLimit,
    remainingUsd: tightest ? round(tightest.rest) : null,
    remainingShare: tightest ? (tightest.limit > 0 ? tightest.rest / tightest.limit : 0) : null,
  };
}

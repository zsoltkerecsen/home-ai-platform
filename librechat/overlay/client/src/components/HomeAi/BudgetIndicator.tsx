import { memo } from 'react';
import { TooltipAnchor } from '@librechat/client';
import { formatUsd, useHomeAiBudget, useRefreshAfterAnswer } from './api';
import { cn } from '~/utils';

/** The top bar's budget chip: what is left of this month's budget. */
function BudgetIndicator() {
  useRefreshAfterAnswer();
  const { data, isError } = useHomeAiBudget();
  if (isError || !data) {
    return null;
  }

  let label: string;
  let tone = 'text-text-primary';
  if (data.state === 'block') {
    label = 'Budget used up';
    tone = 'text-red-600 dark:text-red-400';
  } else if (data.state === 'downgrade') {
    label = 'Budget used up · cheaper models only';
    tone = 'text-amber-600 dark:text-amber-400';
  } else if (data.remainingUsd == null) {
    label = 'No monthly limit';
  } else {
    label = `${formatUsd(data.remainingUsd)} left this month`;
    if ((data.remainingShare ?? 1) < 0.2) tone = 'text-amber-600 dark:text-amber-400';
  }

  const lines = [
    data.userLimitUsd != null
      ? `You: ${formatUsd(data.userSpendUsd)} of ${formatUsd(data.userLimitUsd)} used`
      : `You: ${formatUsd(data.userSpendUsd)} used, no personal limit`,
    data.familyLimitUsd != null
      ? `Family: ${formatUsd(data.familySpendUsd)} of ${formatUsd(data.familyLimitUsd)} used`
      : null,
  ].filter(Boolean);

  return (
    <TooltipAnchor
      description={lines.join(' · ')}
      render={
        <div
          data-testid="homeai-budget"
          data-state={data.state}
          className={cn(
            'border-border-light bg-presentation rounded-theme-control flex h-9 shrink-0 items-center gap-2 border px-3 text-sm',
            tone,
          )}
        >
          {data.remainingShare != null && data.state === 'ok' && (
            <span
              aria-hidden="true"
              className="bg-surface-tertiary relative h-1.5 w-10 overflow-hidden rounded-full"
            >
              <span
                className="absolute inset-y-0 start-0 rounded-full bg-current opacity-70"
                style={{ width: `${Math.max(2, Math.round((data.remainingShare ?? 0) * 100))}%` }}
              />
            </span>
          )}
          <span className="truncate">{label}</span>
        </div>
      }
    />
  );
}

export default memo(BudgetIndicator);

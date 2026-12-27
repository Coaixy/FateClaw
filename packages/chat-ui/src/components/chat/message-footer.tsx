'use client';

import { ChevronDown, Clock3 } from 'lucide-react';
import type { ReactNode } from 'react';

const CURRENT_COMPACT_COST_RE = /^(积分实扣|積分實扣|Credits charged)\s+(.+)$/;

function compactCostLabel(label: string): string {
  const currentMatch = label.match(CURRENT_COMPACT_COST_RE);
  if (currentMatch) {
    const action = currentMatch[1];
    const amount = currentMatch[2];
    if (action === 'Credits charged') return `Charged ${amount}`;
    if (action === '積分實扣') return `實扣 ${amount}`;
    return `实扣 ${amount}`;
  }

  return label;
}

function MetricChip({
  children,
  ariaLabel,
}: {
  children: ReactNode;
  ariaLabel?: string;
}) {
  return (
    <span
      aria-label={ariaLabel}
      className="inline-flex min-h-5 min-w-0 items-center text-muted"
    >
      {children}
    </span>
  );
}

export function MessageFooter({
  isBot,
  durationLabel,
  costLabels,
  compact,
}: {
  isBot: boolean;
  durationLabel?: string | null;
  costLabels?: string[];
  compact?: boolean;
}) {
  const hasMetrics = !!durationLabel || (costLabels?.length ?? 0) > 0;
  if (!hasMetrics) {
    return null;
  }
  if (compact && isBot) {
    const [cost, ...usage] = costLabels ?? [];
    const metrics = (
      <span className="lf-metrics">
        {durationLabel && (
          <span>
            <Clock3 size={14} strokeWidth={1.7} aria-hidden="true" />
            {durationLabel}
          </span>
        )}
        {cost && (
          <span>
            {compactCostLabel(cost)}
            {usage.length > 0 && <ChevronDown size={14} aria-hidden="true" />}
          </span>
        )}
      </span>
    );
    return usage.length ? (
      <details className="lf-usage">
        <summary>{metrics}</summary>
        {usage.join(' · ')}
      </details>
    ) : (
      metrics
    );
  }

  const alignClass = isBot ? 'items-start text-left' : 'items-end text-right';
  const metricsAlignClass = isBot
    ? 'justify-items-start sm:justify-start'
    : 'justify-items-end sm:justify-end';

  return (
    <div
      className={`mt-1.5 flex max-w-full flex-col gap-1 px-1 text-[12px] tabular-nums ${alignClass}`}
    >
      <div
        className={`flex max-w-full flex-wrap gap-x-3 gap-y-1 ${metricsAlignClass}`}
      >
        {durationLabel ? <MetricChip>{durationLabel}</MetricChip> : null}
        {costLabels?.map((costLabel) => (
          <MetricChip key={costLabel} ariaLabel={costLabel}>
            {compactCostLabel(costLabel)}
          </MetricChip>
        ))}
      </div>
    </div>
  );
}

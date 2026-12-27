'use client';

import { type ReactNode } from 'react';
import { X, type LucideIcon } from 'lucide-react';

export interface AdminFilterChipData {
  key: string;
  label: ReactNode;
  icon?: LucideIcon;
  onClear: () => void;
}

function AdminFilterChip({ chip }: { chip: AdminFilterChipData }) {
  const Icon = chip.icon;
  return (
    <span className="inline-flex h-7 items-center gap-1 rounded-md border border-hairline bg-surface-card pl-2 pr-1 text-[12px] font-medium text-body">
      {Icon ? <Icon size={12} className="text-muted" /> : null}
      <span className="max-w-[14rem] truncate">{chip.label}</span>
      <button
        type="button"
        onClick={chip.onClear}
        aria-label={`清除筛选 ${typeof chip.label === 'string' ? chip.label : chip.key}`}
        className="ml-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-hairline/60 hover:text-ink"
      >
        <X size={12} />
      </button>
    </span>
  );
}

export function AdminActiveFilters({
  chips,
  onClear,
  actions,
}: {
  chips: AdminFilterChipData[];
  onClear: () => void;
  actions?: ReactNode;
}) {
  if (chips.length === 0) return null;
  const showClearAll = chips.length > 1;

  return (
    <div className="flex flex-wrap items-center gap-2 pt-2">
      <span className="text-[12px] text-muted">当前筛选</span>
      {chips.map((chip) => (
        <AdminFilterChip key={chip.key} chip={chip} />
      ))}
      {showClearAll ? (
        <button
          type="button"
          onClick={onClear}
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-muted transition-colors hover:bg-hairline/60 hover:text-ink"
        >
          <X size={12} />
          清空全部
        </button>
      ) : null}
      {actions ? (
        <span className="ml-auto flex items-center gap-2">{actions}</span>
      ) : null}
    </div>
  );
}

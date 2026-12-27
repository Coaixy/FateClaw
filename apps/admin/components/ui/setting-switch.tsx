'use client';

import { Loader2 } from 'lucide-react';
export function SettingSwitch({
  label,
  checked,
  onChange,
  busy,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  busy?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      aria-busy={!!busy}
      disabled={busy || disabled}
      onClick={() => onChange(!checked)}
      className="agent-switch"
    >
      <span>{busy && <Loader2 size={14} className="animate-spin" />}</span>
    </button>
  );
}

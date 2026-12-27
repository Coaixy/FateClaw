'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { RefreshCw, X, type LucideIcon } from 'lucide-react';

export function PageHeading({
  title,
  icon: Icon,
  children,
  onRefresh,
  busy,
}: {
  title: string;
  icon: LucideIcon;
  children?: ReactNode;
  onRefresh?: () => void;
  busy?: boolean;
}) {
  return (
    <header className="desk-heading">
      <h1>
        <span className="heading-symbol">
          <Icon aria-hidden size={23} strokeWidth={1.75} />
        </span>
        {title}
      </h1>
      <div>
        {children}
        {onRefresh && (
          <button
            type="button"
            className="desk-button square"
            title="刷新"
            aria-label="刷新"
            disabled={busy}
            onClick={onRefresh}
          >
            <RefreshCw size={16} className={busy ? 'animate-spin' : ''} />
          </button>
        )}
      </div>
    </header>
  );
}

// Contour lines echo the landscape in the navigation rail.
function Contours({ index }: { index: number }) {
  const strokes = [
    'M-10 90 C28 90 33 28 63 37 S88 84 135 35',
    'M-10 83 Q30 55 62 69 T140 8',
    'M-10 110 C50 100 16 57 68 56 S100 30 140 8',
    'M-10 92 Q31 40 62 64 T140 20',
  ];
  return (
    <svg
      aria-hidden
      className="stat-contour"
      viewBox="0 0 124 94"
      fill="none"
      stroke="currentColor"
      strokeWidth=".85"
    >
      {Array.from({ length: 16 }, (_, i) => (
        <path
          key={i}
          d={strokes[index % strokes.length]}
          transform={'translate(' + i * 1.4 + ' ' + (i * 4 - 12) + ')'}
        />
      ))}
    </svg>
  );
}

export function Figures({
  items,
}: {
  items: {
    label: string;
    value: string;
    unit?: string;
    sub?: string;
    icon: LucideIcon;
  }[];
}) {
  return (
    <div className="desk-figures">
      {items.map(({ icon: Icon, label, value, unit, sub }, i) => (
        <div className="desk-panel" key={label}>
          <Contours index={i} />
          <span className="stat-caption">
            <i>
              <Icon size={20} strokeWidth={1.8} aria-hidden />
            </i>
            {label}
          </span>
          <strong
            title={value + (unit ? ' ' + unit : '')}
            className={
              value.length > 10
                ? 'long-number'
                : value.length > 7
                  ? 'medium-number'
                  : undefined
            }
          >
            {value}
            {unit && <em>{unit}</em>}
          </strong>
          {sub && <small>{sub}</small>}
        </div>
      ))}
    </div>
  );
}

export function Segments<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: readonly {
    id: T;
    name: string;
    count?: number;
    icon?: LucideIcon;
  }[];
  value: T;
  onChange: (id: T) => void;
  label: string;
}) {
  return (
    <div className="desk-segments" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          type="button"
          key={o.id}
          aria-pressed={o.id === value}
          onClick={() => onChange(o.id)}
        >
          {o.icon && <o.icon size={15} strokeWidth={1.8} aria-hidden />}
          {o.name}
          {o.count !== undefined && <span>{o.count.toLocaleString()}</span>}
        </button>
      ))}
    </div>
  );
}

export function SidePanel({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className="desk-drawer"
      ref={ref}
      aria-label={title}
      onCancel={onClose}
      onClick={(e) => {
        if (
          e.target === e.currentTarget &&
          e.clientX < e.currentTarget.getBoundingClientRect().left
        )
          onClose();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button
          className="desk-button square"
          type="button"
          aria-label="关闭"
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      <div className="desk-drawer-body">{children}</div>
    </dialog>
  );
}

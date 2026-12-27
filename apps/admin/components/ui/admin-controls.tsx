'use client';

import { useState } from 'react';
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  TextareaHTMLAttributes,
} from 'react';
import { Check, Copy, Loader2, type LucideIcon } from 'lucide-react';

const CONTROL_BASE =
  'w-full rounded-md border border-hairline bg-canvas text-[13px] outline-none transition-colors focus:border-primary/45 disabled:cursor-not-allowed disabled:opacity-50';

export function AdminField({
  label,
  hint,
  required,
  children,
  className = '',
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className="mb-1 block text-[12px] text-muted">
        {label}
        {required ? <span className="ml-0.5 text-error">*</span> : null}
      </span>
      {children}
      {hint ? (
        <span className="mt-1 block text-[11px] leading-4 text-muted-soft">
          {hint}
        </span>
      ) : null}
    </label>
  );
}

export function AdminInput({
  className = '',
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input className={`h-9 px-2.5 ${CONTROL_BASE} ${className}`} {...props} />
  );
}

export function AdminTextarea({
  className = '',
  rows = 3,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      rows={rows}
      className={`resize-y px-2.5 py-2 leading-relaxed ${CONTROL_BASE} ${className}`}
      {...props}
    />
  );
}

export function AdminPrimaryButton({
  icon: Icon,
  loading = false,
  children,
  className = '',
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: LucideIcon;
  loading?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={`inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md bg-primary px-3.5 text-[13px] font-medium text-on-primary transition-colors hover:bg-primary-active disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
      {...props}
    >
      {loading ? (
        <Loader2 size={13} className="animate-spin" />
      ) : Icon ? (
        <Icon size={13} />
      ) : null}
      {children}
    </button>
  );
}

export function AdminSecondaryButton({
  icon: Icon,
  children,
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  icon?: LucideIcon;
}) {
  return (
    <button
      type="button"
      className={`inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-hairline bg-surface-card px-3.5 text-[13px] font-medium text-body transition-colors hover:text-ink disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
      {...props}
    >
      {Icon ? <Icon size={13} /> : null}
      {children}
    </button>
  );
}

export function AdminCopyButton({
  text,
  label,
  className = '',
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {}
  };
  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      title={label || '复制'}
      aria-label={copied ? '已复制' : label || '复制'}
      className={`inline-flex items-center gap-1 rounded p-0.5 align-middle text-muted transition-colors hover:text-primary ${className}`}
    >
      {copied ? (
        <Check size={12} className="text-success" />
      ) : (
        <Copy size={12} />
      )}
      {label ? <span className="text-[11px]">{label}</span> : null}
    </button>
  );
}

type AdminBadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'error';

const badgeToneClass: Record<AdminBadgeTone, string> = {
  neutral: 'border-hairline bg-surface-card text-muted',
  primary: 'border-primary/30 bg-primary/10 text-primary',
  success: 'border-success/30 bg-success/10 text-success',
  warning: 'border-warning/30 bg-warning/10 text-warning',
  error: 'border-error/30 bg-error/10 text-error',
};

export function AdminStatusBadge({
  tone,
  icon: Icon,
  children,
}: {
  tone: AdminBadgeTone;
  icon?: LucideIcon;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badgeToneClass[tone]}`}
    >
      {Icon ? <Icon size={11} /> : null}
      {children}
    </span>
  );
}

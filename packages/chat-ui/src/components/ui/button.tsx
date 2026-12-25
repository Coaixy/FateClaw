'use client';
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '../../utils/chart/cn';

const styles = {
  primary: 'bg-ink text-canvas hover:bg-body-strong',
  secondary: 'bg-surface-soft text-ink hover:bg-surface-cream-strong',
  'secondary-on-dark':
    'bg-surface-dark-elevated text-on-dark hover:bg-surface-dark-soft',
  danger: 'bg-error/10 text-error hover:bg-error/20',
  ghost: 'text-muted hover:text-ink hover:bg-surface-soft',
  'text-link': 'text-primary hover:underline bg-transparent',
};
const sizes = {
  sm: 'min-h-9 px-3 text-[13px] gap-1.5 rounded-lg',
  md: 'min-h-11 px-5 text-sm gap-2 rounded-xl',
  lg: 'min-h-12 px-6 text-base gap-2 rounded-xl',
};
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof styles;
  size?: keyof typeof sizes;
  loading?: boolean;
  icon?: ReactNode;
}
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      loading,
      icon,
      children,
      className,
      disabled,
      ...props
    },
    ref,
  ) => (
    <button
      ref={ref}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'ui-button inline-flex items-center justify-center text-center font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
        styles[variant],
        sizes[size],
        className,
      )}
      {...props}
    >
      {loading ? (
        <Loader2 size={16} className="animate-spin shrink-0" aria-hidden />
      ) : (
        icon
      )}
      <span>{children}</span>
    </button>
  ),
);
Button.displayName = 'Button';

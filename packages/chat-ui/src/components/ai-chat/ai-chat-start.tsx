'use client';

import type { ReactNode } from 'react';
import { BrandSeal } from '../brand/brand-marks';

export function AiChatEmptyState({
  title,
  description,
  hint,
  frameClassName = 'justify-center',
  maxWidthClassName = 'max-w-xl',
  children,
}: {
  title: string;
  description: string;
  hint?: string;
  frameClassName?: string;
  maxWidthClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className={`flex h-full flex-col items-center px-3 ${frameClassName}`}>
      <div
        className={`w-full ${maxWidthClassName} flex flex-col items-center gap-3.5`}
      >
        <BrandSeal className="mb-2 size-12" />
        {(title || description) && (
          <div className="text-center space-y-1">
            {title && (
              <h1 className="font-display text-[22px] sm:text-[26px] lg:text-[28px] font-semibold tracking-tight text-ink">
                {title}
              </h1>
            )}
            {description && (
              <p className="text-[12px] sm:text-[13px] text-muted">
                {description}
              </p>
            )}
          </div>
        )}
        <div className="w-full">{children}</div>
        {hint && (
          <p className="text-center text-[10px] sm:text-[11px] text-muted/50 select-none">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

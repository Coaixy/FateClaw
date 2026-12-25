'use client';

import type { ReactNode } from 'react';

interface PaipanFormProps {
  children: ReactNode;
  finalContent?: ReactNode;
}

export function PaipanForm({ children, finalContent }: PaipanFormProps) {
  return (
    <div className="lf-method-form">
      {children}
      {finalContent}
    </div>
  );
}

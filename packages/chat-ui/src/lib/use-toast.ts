'use client';

import { createContext, useContext } from 'react';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastItem {
  action?: ToastAction;
  id: number;
  type: ToastType;
  message: string;
  exiting?: boolean;
}

export interface ToastContextValue {
  toast: (
    type: ToastType,
    message: string,
    duration?: number,
    action?: ToastAction,
  ) => void;
}

export const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}

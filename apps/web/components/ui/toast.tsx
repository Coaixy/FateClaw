'use client';

import { usePathname } from 'next/navigation';
import { useState, useCallback, useRef, useEffect } from 'react';
import { CheckCircle2, XCircle, AlertTriangle, Info } from 'lucide-react';
import {
  ToastContext,
  ToastItem,
  ToastType,
  type ToastAction,
} from '@fateclaw/chat-ui/lib/use-toast';

const MAX_VISIBLE = 3;

const icons: Record<ToastType, typeof CheckCircle2> = {
  success: CheckCircle2,
  error: XCircle,
  warning: AlertTriangle,
  info: Info,
};

const styles: Record<ToastType, string> = {
  success: 'text-ink',
  error: 'text-error',
  warning: 'text-ink',
  info: 'text-ink',
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const idRef = useRef(0);
  const path = usePathname();
  useEffect(() => {
    setToasts((items) =>
      items.some((item) => item.action)
        ? items.filter((item) => !item.action)
        : items,
    );
  }, [path]);

  const removeToast = useCallback((id: number) => {
    setToasts((prev) =>
      prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)),
    );
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 200);
  }, []);

  const toast = useCallback(
    (
      type: ToastType,
      message: string,
      duration = 2500,
      action?: ToastAction,
    ) => {
      const id = ++idRef.current;
      setToasts((prev) => {
        const next = [
          ...prev.filter((t) => t.message !== message || t.type !== type),
          { id, type, message, action },
        ];
        return next.slice(-MAX_VISIBLE);
      });
      setTimeout(() => removeToast(id), duration);
    },
    [removeToast],
  );

  return (
    <ToastContext value={{ toast }}>
      {children}
      <div
        className="ui-notices fixed bottom-5 left-1/2 z-[300] flex w-[calc(100vw-2rem)] max-w-[360px] -translate-x-1/2 flex-col-reverse items-center gap-2 pointer-events-none"
        role="status"
        aria-live="polite"
      >
        {toasts.map((t) => {
          const Icon = icons[t.type];
          return (
            <div
              key={t.id}
              role={t.type === 'error' ? 'alert' : undefined}
              className={`ui-notice pointer-events-auto flex min-w-[180px] max-w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-center text-[13px] font-medium leading-normal border border-hairline bg-surface-raised shadow-raised ${styles[t.type]} ${
                t.exiting ? 'animate-toast-exit' : 'animate-toast-enter'
              }`}
            >
              <Icon size={16} className="shrink-0" />
              {t.message}
              {t.action && (
                <button
                  type="button"
                  disabled={t.exiting}
                  className="ui-undo"
                  onClick={() => {
                    removeToast(t.id);
                    t.action?.run();
                  }}
                >
                  {t.action.label}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </ToastContext>
  );
}

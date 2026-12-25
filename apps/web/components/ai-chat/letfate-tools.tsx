'use client';

import { useState, useRef, useEffect, type KeyboardEvent } from 'react';
import {
  ClipboardPaste,
  Layers,
  Ellipsis,
  SlidersHorizontal,
  X,
  LoaderCircle,
  ArrowUp,
  RefreshCw,
} from 'lucide-react';
import type {
  PaipanCatalogItem,
  PaipanPreviewResponse,
} from '@/features/paipan/api';
import { paipanApi } from '@/features/paipan/api';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/use-toast';

export type ChartSeed = {
  skill: string;
  draft: Record<string, unknown>;
  preview?: PaipanPreviewResponse;
};
type Panel = 'iching-paipan' | 'qimen-paipan' | 'more';
const six = 'iching-paipan',
  qi = 'qimen-paipan';

export function chinaTime(now: Date) {
  return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 16);
}
export function quickChartInput(
  numbers: string[],
  time: string,
  panType: string,
  skill: string,
) {
  if (skill === six) {
    if (
      numbers.length !== 3 ||
      numbers.some((n) => !/^\d{1,9}$/.test(n) || Number(n) < 1)
    )
      return null;
    return { method: 'three', numbers: numbers.map(Number) };
  }
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(time)) return null;
  return {
    solarDate: time.slice(0, 10),
    hour: Number(time.slice(11, 13)),
    minute: Number(time.slice(14)),
    panType,
  };
}

export function QuickTools({
  catalog,
  loading,
  disabled,
  onOpen,
  onPaste,
  onBoards,
  onReload,
  onExpand,
}: {
  catalog: PaipanCatalogItem[];
  loading: boolean;
  disabled: boolean;
  onOpen: (skill: string, seed?: ChartSeed) => void;
  onPaste: () => void;
  onBoards?: () => void;
  onReload: () => void;
  onExpand: (v: boolean) => void;
}) {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [numbers, setNumbers] = useState(['', '', '']);
  const [time, setTime] = useState('');
  const [panType, setPanType] = useState('转盘');
  const [busy, setBusy] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    onExpand(Boolean(panel));
    if (!panel) return;
    const inputs = group.current?.querySelectorAll('input');
    (
      Array.from(inputs ?? []).find((i) => !i.value) ??
      inputs?.[0] ??
      group.current?.querySelector('button')
    )?.focus({ preventScroll: true });
  }, [panel, onExpand]);
  const close = () => {
    if (!busy) {
      setPanel(null);
      trigger.current?.focus({ preventScroll: true });
    }
  };
  const buttons = [six, qi, 'more'] as const;
  const input = quickChartInput(numbers, time, panType, panel ?? six);
  const full = () => {
    if (panel && panel !== 'more') {
      const draft =
        panel === six
          ? {
              method: 'three',
              numbers: numbers.map((n) => (n ? Number(n) : undefined)),
              $useCurrentTime: true,
            }
          : { ...input, panType, $useCurrentTime: !input };
      onOpen(panel, { skill: panel, draft });
      setPanel(null);
    }
  };
  const submit = async () => {
    if (!input || !panel || panel === 'more' || busy || disabled) return;
    setBusy(true);
    try {
      const preview = await paipanApi.preview({ skill: panel, input });
      if (mounted.current)
        onOpen(panel, {
          skill: panel,
          draft: { ...input, $useCurrentTime: panel === six },
          preview,
        });
      if (mounted.current) setPanel(null);
    } catch (err) {
      if (mounted.current)
        toast(
          'error',
          err instanceof Error
            ? err.message
            : t('aiChat.paipanSheet.toast.previewFailed'),
        );
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const keyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      const inputs = Array.from(group.current?.querySelectorAll('input') ?? []);
      const next =
        inputs[inputs.indexOf(e.target) + 1] ?? inputs.find((i) => !i.value);
      if (next) next.focus();
      else void submit();
    }
  };
  return (
    <>
      {panel && (
        <div className="lf-panel" key={panel} ref={group} onKeyDown={keyDown}>
          <div className="lf-panel-head">
            <strong>
              {t(
                panel === six
                  ? 'letfate.numbers'
                  : panel === qi
                    ? 'letfate.time'
                    : 'letfate.more',
              )}
            </strong>
            {panel !== 'more' && (
              <button
                type="button"
                className="lf-quick"
                onClick={full}
                disabled={busy}
              >
                <SlidersHorizontal size={14} />
                {t('letfate.options')}
              </button>
            )}
            <button
              type="button"
              className="lf-control"
              onClick={close}
              disabled={busy}
              aria-label={t('sidebar.closeMenu')}
            >
              <X size={16} />
            </button>
          </div>
          {panel === 'more' ? (
            <div className="lf-methods">
              {onBoards && (
                <button
                  type="button"
                  onClick={() => {
                    setPanel(null);
                    onBoards();
                  }}
                >
                  <Layers size={15} />
                  {t('letfate.choose')}
                </button>
              )}
              {catalog.map((item) => (
                <button
                  type="button"
                  key={item.skill}
                  onClick={() => {
                    setPanel(null);
                    onOpen(item.skill);
                  }}
                >
                  {item.name.replace(/排[盤盘]$/, '')}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setPanel(null);
                  onPaste();
                }}
              >
                <ClipboardPaste size={15} />
                {t('letfate.paste')}
              </button>
            </div>
          ) : (
            <div className="lf-fields">
              {panel === six ? (
                numbers.map((value, n) => (
                  <input
                    key={n}
                    type="text"
                    inputMode="numeric"
                    value={value}
                    placeholder={
                      locale === 'en' ? String(n + 1) : ['一', '二', '三'][n]
                    }
                    maxLength={9}
                    aria-label={t('letfate.digit', { n: n + 1 })}
                    onChange={(e) => {
                      const v = e.target.value.normalize('NFKC');
                      if (/^\d*$/.test(v))
                        setNumbers((prev) =>
                          prev.map((p, i) => (i === n ? v : p)),
                        );
                    }}
                    onPaste={(e) => {
                      const parts = e.clipboardData
                        .getData('text')
                        .normalize('NFKC')
                        .trim()
                        .split(/[\s,，、]+/);
                      if (quickChartInput(parts, '', '', six)) {
                        e.preventDefault();
                        setNumbers(parts);
                      }
                    }}
                  />
                ))
              ) : (
                <>
                  <input
                    type="datetime-local"
                    value={time}
                    aria-label={t('letfate.time')}
                    onChange={(e) => setTime(e.target.value)}
                  />
                  <select
                    value={panType}
                    aria-label={t('aiChat.paipanFlows.qimen.panTypeTitle')}
                    onChange={(e) => setPanType(e.target.value)}
                  >
                    <option value="转盘">
                      {t('aiChat.paipanFlows.qimen.rotating')}
                    </option>
                    <option value="鸣法">
                      {t('aiChat.paipanFlows.qimen.mingfa')}
                    </option>
                  </select>
                  <small>{t('letfate.zone')}</small>
                </>
              )}
              <button
                type="button"
                className="lf-cast"
                onClick={() => void submit()}
                disabled={!input || busy || disabled}
              >
                {t(panel === six ? 'letfate.cast' : 'letfate.castQi')}
                {busy ? (
                  <LoaderCircle size={16} className="animate-spin" />
                ) : (
                  <ArrowUp size={16} />
                )}
              </button>
            </div>
          )}
        </div>
      )}
      <div className="lf-tools">
        {buttons.map((id) =>
          id !== 'more' &&
          !loading &&
          !catalog.some((i) => i.skill === id) ? null : (
            <button
              type="button"
              className="lf-quick"
              key={id}
              disabled={disabled || busy || (loading && id !== 'more')}
              aria-expanded={panel === id}
              aria-label={id === 'more' ? t('letfate.more') : undefined}
              onClick={(e) => {
                trigger.current = e.currentTarget;
                if (id === qi && !time) setTime(chinaTime(new Date()));
                setPanel(panel === id ? null : id);
              }}
            >
              {id === 'more' ? (
                <Ellipsis size={19} />
              ) : (
                <>
                  <svg
                    width="17"
                    height="17"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    fill="none"
                    strokeLinecap="round"
                  >
                    <path
                      d={
                        id === six
                          ? 'M3 5h18M3 10h7m4 0h7M3 15h18M3 20h7m4 0h7'
                          : 'M12 2 22 12 12 22 2 12ZM12 7v10M7 12h10M12 5l7 7-7 7-7-7Z'
                      }
                    />
                  </svg>
                  {t(id === six ? 'letfate.six' : 'letfate.qi')}
                </>
              )}
            </button>
          ),
        )}
        {!loading && !catalog.length && (
          <button
            type="button"
            className="lf-control"
            aria-label={t('letfate.reload')}
            onClick={onReload}
          >
            <RefreshCw size={15} />
          </button>
        )}
      </div>
    </>
  );
}

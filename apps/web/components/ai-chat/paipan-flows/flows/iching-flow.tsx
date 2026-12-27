'use client';

import { positiveCastNumber } from '@fateclaw/contracts/chat';
import { useEffect, useRef } from 'react';
import {
  Button,
  IconButton,
  Input,
  FieldLabel,
  OptionPicker,
} from '@fateclaw/chat-ui/ui';
import { Plus, RotateCcw, Undo2, X } from 'lucide-react';

import { lineValue, readTosses, tossCoins, type Toss } from '../coin-toss';
import { PaipanForm } from '../shared/paipan-form';
import type {
  ChoiceGridOption,
  PaipanFlowChange,
  PaipanFlowProps,
} from '../types';
import { useI18n } from '@/lib/i18n';

type TranslateFn = ReturnType<typeof useI18n>['t'];

type YaoValue = '6' | '7' | '8' | '9';
type ManualYaoSlot = YaoValue | undefined;

const YAO_SLOT_COUNT = 6;
const EMPTY_MANUAL_YAO_SLOTS: ManualYaoSlot[] = Array.from(
  { length: YAO_SLOT_COUNT },
  () => undefined,
);
const YAO_CLICK_ORDER: YaoValue[] = ['7', '8', '9', '6'];
const YAO_DISPLAY_ORDER = [5, 4, 3, 2, 1, 0] as const;
const YAO_VALUE_TONES: Record<YaoValue, string> = {
  '6': 'border-rose-500/45 bg-rose-500/12 text-ink',
  '7': 'border-primary/45 bg-primary/12 text-ink',
  '8': 'border-hairline bg-surface-card/90 text-ink',
  '9': 'border-amber-500/50 bg-amber-500/14 text-ink',
};

function normalizeNumberSlots(
  rawSlots: unknown,
  numbers: unknown,
  method: string,
): string[] {
  const source = Array.isArray(rawSlots)
    ? rawSlots
    : Array.isArray(numbers)
      ? numbers
      : [];
  const count = method === 'three' ? 3 : Math.max(2, source.length);
  return Array.from({ length: count }, (_, index) => {
    const value = source[index];
    return typeof value === 'string'
      ? value
      : typeof value === 'number' && Number.isFinite(value)
        ? String(value)
        : '';
  });
}

function isValidNumberSlot(value: string): boolean {
  return /^[+-]?\d+$/.test(value) && positiveCastNumber(Number(value));
}

function buildNumberSlotChanges(slots: string[]): PaipanFlowChange[] {
  return [
    { path: ['$numberSlots'], value: slots },
    {
      path: ['numbers'],
      // Keep empty positions in the draft; submitting a compacted list changes the cast.
      value: slots.every(isValidNumberSlot) ? slots.map(Number) : undefined,
    },
  ];
}

function NumberSlotsInput({
  slots,
  resizable,
  onChange,
}: {
  slots: string[];
  resizable: boolean;
  onChange: (slots: string[]) => void;
}) {
  const { t } = useI18n();

  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">
        {t(
          resizable
            ? 'aiChat.paipanFlows.iching.numberList'
            : 'letfate.numbers',
        )}
      </legend>
      <div className="lf-numbers">
        {slots.map((value, index) => {
          const label = resizable
            ? t('aiChat.paipanFlows.iching.numberSlot', { index: index + 1 })
            : t(['letfate.first', 'letfate.second', 'letfate.third'][index]);
          const invalid = !!value && !isValidNumberSlot(value);
          return (
            <div key={index} className="min-w-0">
              <div className="flex items-center justify-between">
                <FieldLabel title={label} />
                {resizable && slots.length > 2 && (
                  <IconButton
                    className="lf-remove"
                    label={t('aiChat.paipanFlows.iching.removeNumber', {
                      index: index + 1,
                    })}
                    onClick={() =>
                      onChange(slots.filter((_, i) => i !== index))
                    }
                  >
                    <X size={15} />
                  </IconButton>
                )}
              </div>
              <Input
                type="text"
                inputMode="numeric"
                aria-label={label}
                value={value}
                aria-invalid={invalid || undefined}
                title={invalid ? '请填写正整数' : undefined}
                enterKeyHint={index + 1 < slots.length ? 'next' : 'done'}
                onKeyDown={(e) => {
                  if (
                    e.key !== 'Enter' ||
                    e.nativeEvent.isComposing ||
                    e.keyCode === 229
                  )
                    return;
                  e.preventDefault();
                  const fields = Array.from(
                    e.currentTarget
                      .closest('fieldset')!
                      .querySelectorAll('input'),
                  );
                  const next =
                    fields[index + 1] ??
                    fields.find((field) => !isValidNumberSlot(field.value));
                  if (next) next.focus();
                  else
                    e.currentTarget
                      .closest('[role="dialog"]')
                      ?.querySelector<HTMLButtonElement>('.ui-actions button')
                      ?.focus();
                }}
                onChange={(e) => {
                  const next = slots.slice();
                  next[index] = e.currentTarget.value.normalize('NFKC').trim();
                  onChange(next);
                }}
                onPaste={(e) => {
                  const parts = e.clipboardData
                    .getData('text')
                    .normalize('NFKC')
                    .trim()
                    .split(/[\s,、]+/);
                  if (
                    parts.length === slots.length &&
                    parts.every(isValidNumberSlot)
                  ) {
                    e.preventDefault();
                    onChange(parts);
                  }
                }}
              />
              {invalid && (
                <p className="ui-hint text-error">
                  {t('aiChat.paipanFlows.iching.integerRequired')}
                </p>
              )}
              {invalid && (
                <small role="alert" className="text-error">
                  请填写正整数
                </small>
              )}
            </div>
          );
        })}
      </div>
      {resizable && (
        <Button
          variant="secondary"
          className="mt-3"
          type="button"
          onClick={() => onChange([...slots, ''])}
          icon={<Plus size={16} />}
        >
          {t('aiChat.paipanFlows.iching.addNumber')}
        </Button>
      )}
    </fieldset>
  );
}

function buildIchingMethodOptions(t: TranslateFn): ChoiceGridOption[] {
  return [
    {
      value: 'coins',
      label: t('aiChat.paipanFlows.iching.coins'),
    },
    {
      value: 'three',
      label: t('aiChat.paipanFlows.iching.methods.three.label'),
      hint: t('aiChat.paipanFlows.iching.methods.three.hint'),
    },
    {
      value: 'dayan',
      label: t('aiChat.paipanFlows.iching.methods.dayan.label'),
      hint: t('aiChat.paipanFlows.iching.methods.dayan.hint'),
    },
    {
      value: 'lueshifa',
      label: t('aiChat.paipanFlows.iching.methods.lueshifa.label'),
      hint: t('aiChat.paipanFlows.iching.methods.lueshifa.hint'),
    },
    {
      value: 'time',
      label: t('aiChat.paipanFlows.iching.methods.time.label'),
      hint: t('aiChat.paipanFlows.iching.methods.time.hint'),
    },
    {
      value: 'array',
      label: t('aiChat.paipanFlows.iching.methods.array.label'),
      hint: t('aiChat.paipanFlows.iching.methods.array.hint'),
    },
    {
      value: 'manual',
      label: t('aiChat.paipanFlows.iching.methods.manual.label'),
      hint: t('aiChat.paipanFlows.iching.methods.manual.hint'),
    },
  ];
}

function getYaoPositionLabel(t: TranslateFn, index: number): string {
  return t(`aiChat.paipanFlows.iching.yaoPositions.${index}`);
}

function getYaoValueCopy(t: TranslateFn, value: YaoValue) {
  return {
    label: t(`aiChat.paipanFlows.iching.yaoValues.${value}.label`),
    helper: t(`aiChat.paipanFlows.iching.yaoValues.${value}.helper`),
    tone: YAO_VALUE_TONES[value],
  };
}

function normalizeYaoValue(value: unknown): ManualYaoSlot {
  return value === '6' || value === '7' || value === '8' || value === '9'
    ? value
    : undefined;
}

function normalizeManualYaoSlots(
  rawSlots: unknown,
  rawYao: string,
): ManualYaoSlot[] {
  if (Array.isArray(rawSlots)) {
    return Array.from({ length: YAO_SLOT_COUNT }, (_, index) =>
      normalizeYaoValue(rawSlots[index]),
    );
  }

  const yaoCharacters = rawYao.trim().slice(0, YAO_SLOT_COUNT).split('');
  if (yaoCharacters.length > 0) {
    return Array.from({ length: YAO_SLOT_COUNT }, (_, index) =>
      normalizeYaoValue(yaoCharacters[index]),
    );
  }

  return [...EMPTY_MANUAL_YAO_SLOTS];
}

function buildYaoStringFromSlots(slots: ManualYaoSlot[]): string | undefined {
  if (slots.length !== YAO_SLOT_COUNT || slots.some((value) => !value)) {
    return undefined;
  }
  return slots.join('');
}

function buildManualYaoChanges(slots: ManualYaoSlot[]): PaipanFlowChange[] {
  const hasAnyValue = slots.some(Boolean);
  return [
    {
      path: ['$manualYaoSlots'],
      value: hasAnyValue ? slots : undefined,
    },
    {
      path: ['yao'],
      value: buildYaoStringFromSlots(slots),
    },
  ];
}

function getNextYaoValue(current: ManualYaoSlot): YaoValue {
  if (!current) return YAO_CLICK_ORDER[0];
  const currentIndex = YAO_CLICK_ORDER.indexOf(current);
  return YAO_CLICK_ORDER[(currentIndex + 1) % YAO_CLICK_ORDER.length];
}

function YaoLineGlyph({ value }: { value: ManualYaoSlot }) {
  const isYang = value === '7' || value === '9';
  const isMoving = value === '6' || value === '9';
  const lineClassName = value ? 'bg-ink/75' : 'bg-hairline/80';

  return (
    <span className="relative flex h-6 w-full max-w-[190px] items-center justify-center px-5">
      {isYang || !value ? (
        <span className={`h-2 w-full rounded-full ${lineClassName}`} />
      ) : (
        <span className="grid w-full grid-cols-[1fr_28px_1fr] items-center gap-0">
          <span className={`h-2 rounded-full ${lineClassName}`} />
          <span />
          <span className={`h-2 rounded-full ${lineClassName}`} />
        </span>
      )}
      {isMoving && (
        <span className="absolute right-0 h-2 w-2 rounded-full bg-primary shadow-[0_0_0_3px_rgba(255,255,255,0.08)]" />
      )}
    </span>
  );
}

function CoinTray({
  rolls,
  onChange,
}: {
  rolls: Toss[];
  onChange: (rolls: Toss[]) => void;
}) {
  const { t } = useI18n();
  const last = rolls.at(-1);
  const count = rolls.length;
  return (
    <section
      className="lf-toss"
      aria-label={t('aiChat.paipanFlows.iching.coins')}
    >
      <button
        type="button"
        className="lf-coins"
        aria-label={t('aiChat.paipanFlows.iching.tossCoins')}
        disabled={count === YAO_SLOT_COUNT}
        onClick={() => onChange([...rolls, tossCoins()])}
      >
        {(last ?? [2, 2, 2]).map((face, index) => (
          <i
            key={count + '-' + index}
            aria-hidden="true"
            data-face={face}
            data-tossed={!!last}
          />
        ))}
      </button>
      <div className="lf-toss-head">
        <span role="status" aria-atomic="true">
          {t('aiChat.paipanFlows.iching.selectedCount', { count })}
          {last && (
            <span className="sr-only">
              {getYaoPositionLabel(t, count - 1)}{' '}
              {getYaoValueCopy(t, lineValue(last)).helper}
            </span>
          )}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!count}
          icon={<Undo2 size={16} />}
          onClick={() => onChange(rolls.slice(0, -1))}
        >
          {t('aiChat.paipanFlows.iching.undo')}
        </Button>
      </div>
      <ol className="lf-toss-lines">
        {YAO_DISPLAY_ORDER.map((index) => {
          const value = rolls[index] && lineValue(rolls[index]);
          return (
            <li key={index} data-next={count === index} data-value={value}>
              <span>
                <span className="sr-only">{getYaoPositionLabel(t, index)}</span>
                {value}
              </span>
              <i aria-hidden="true" />
              <span>{value ? getYaoValueCopy(t, value).label : null}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function ManualYaoInput({
  slots,
  onChange,
}: {
  slots: ManualYaoSlot[];
  onChange: (slots: ManualYaoSlot[]) => void;
}) {
  const { t } = useI18n();
  const selectedCount = slots.filter(Boolean).length;
  const canClear = selectedCount > 0;

  const updateSlot = (index: number, value: ManualYaoSlot) => {
    const nextSlots = [...slots];
    nextSlots[index] = value;
    onChange(nextSlots);
  };

  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted">
          {t('aiChat.paipanFlows.iching.manualYaoDescription')}
        </p>
        <Button
          type="button"
          variant="ghost"
          className="shrink-0"
          icon={<RotateCcw size={16} />}
          disabled={!canClear}
          onClick={() => onChange([...EMPTY_MANUAL_YAO_SLOTS])}
        >
          {t('aiChat.paipanFlows.iching.clear')}
        </Button>
      </div>

      <div className="mt-4 space-y-1">
        {YAO_DISPLAY_ORDER.map((slotIndex) => {
          const value = slots[slotIndex];
          const copy = value ? getYaoValueCopy(t, value) : null;
          const positionLabel = getYaoPositionLabel(t, slotIndex);
          return (
            <button
              key={`manual-yao-${slotIndex}`}
              type="button"
              onClick={() => updateSlot(slotIndex, getNextYaoValue(value))}
              className={`grid min-h-[46px] w-full grid-cols-[42px_1fr_88px] items-center gap-2 rounded-xl border px-2.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 focus-visible:ring-inset sm:grid-cols-[48px_1fr_104px] sm:px-3 ${
                value
                  ? 'border-primary/25 bg-surface-card/70 text-ink hover:border-primary/45'
                  : 'border-hairline bg-surface-card/45 text-muted hover:border-primary/30 hover:text-ink'
              }`}
              aria-label={t('aiChat.paipanFlows.iching.setYaoAria', {
                position: positionLabel,
                value:
                  copy?.helper ?? t('aiChat.paipanFlows.iching.undetermined'),
              })}
            >
              <span className="text-[13px] font-medium">{positionLabel}</span>
              <span className="flex min-w-0 justify-center">
                <YaoLineGlyph value={value} />
              </span>
              <span
                className={`inline-flex min-h-8 items-center justify-center rounded-lg border px-2.5 text-[13px] font-semibold ${
                  copy?.tone ?? 'border-hairline bg-canvas/25 text-muted'
                }`}
              >
                {copy?.label ?? t('aiChat.paipanFlows.iching.undetermined')}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function IchingFlow({
  draft,
  fieldKit,
  helpers,
  onChange,
  onManyChanges,
  finalContent,
}: PaipanFlowProps) {
  const { t } = useI18n();
  const { DateTimeField, ChoiceGrid } = fieldKit;
  const { getValueAtPath, getCurrentLocalDateParts, fromDateTimeLocalValue } =
    helpers;
  const method =
    typeof getValueAtPath(draft, ['method']) === 'string'
      ? String(getValueAtPath(draft, ['method']))
      : 'dayan';
  const useCurrentTime = getValueAtPath(draft, ['$useCurrentTime']) !== false;
  const customTime = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (useCurrentTime) return;
    // Leave focus on the time choice so mobile pickers only open on request.
    const frame = requestAnimationFrame(async () => {
      const field = customTime.current;
      // Returning from the preview can still be resizing the sheet.
      const motion = field?.closest('[role="dialog"]')?.getAnimations();
      if (motion?.length)
        await Promise.allSettled(motion.map((animation) => animation.finished));
      if (field?.isConnected) field.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [useCurrentTime]);

  const yao =
    typeof getValueAtPath(draft, ['yao']) === 'string'
      ? String(getValueAtPath(draft, ['yao'])).trim()
      : '';
  const manualYaoSlots = normalizeManualYaoSlots(
    getValueAtPath(draft, ['$manualYaoSlots']),
    yao,
  );
  const numbers = getValueAtPath(draft, ['numbers']);
  const rawNumberSlots = getValueAtPath(draft, ['$numberSlots']);
  const numberSlots = normalizeNumberSlots(rawNumberSlots, numbers, method);

  const methodOptions = buildIchingMethodOptions(t);

  return (
    <PaipanForm finalContent={finalContent}>
      <OptionPicker
        title={t('aiChat.paipanFlows.iching.methodTitle')}
        value={method}
        options={methodOptions}
        onChange={(value) => {
          if (!value) return;
          if (value === 'three' || value === 'array') {
            onManyChanges([
              { path: ['method'], value },
              ...buildNumberSlotChanges(
                normalizeNumberSlots(rawNumberSlots, numbers, value),
              ),
            ]);
            return;
          }
          onChange(['method'], value);
        }}
      />

      {method === 'coins' && (
        <CoinTray
          rolls={readTosses(draft)}
          onChange={(rolls) => onChange(['$tosses'], rolls)}
        />
      )}
      {(method === 'three' || method === 'array') && (
        <NumberSlotsInput
          slots={numberSlots}
          resizable={method === 'array'}
          onChange={(slots) => onManyChanges(buildNumberSlotChanges(slots))}
        />
      )}

      {method === 'manual' && (
        <ManualYaoInput
          slots={manualYaoSlots}
          onChange={(slots) => onManyChanges(buildManualYaoChanges(slots))}
        />
      )}

      <ChoiceGrid
        title={t('letfate.castTime')}
        value={useCurrentTime ? 'now' : 'custom'}
        options={[
          {
            value: 'now',
            label: t('letfate.now'),
            hint: t('aiChat.paipanFlows.common.nowRecommended'),
          },
          {
            value: 'custom',
            label: t('letfate.custom'),
            hint: t('aiChat.paipanFlows.iching.customTimeHint'),
          },
        ]}
        onChange={(value) => {
          if (value === 'now') {
            onChange(['$useCurrentTime'], true);
            return;
          }
          const now = getCurrentLocalDateParts();
          onManyChanges([
            { path: ['$useCurrentTime'], value: false },
            {
              path: ['datetime'],
              value:
                typeof getValueAtPath(draft, ['datetime']) === 'string'
                  ? getValueAtPath(draft, ['datetime'])
                  : fromDateTimeLocalValue(now.dateTime),
            },
          ]);
        }}
      />

      {!useCurrentTime && (
        <div ref={customTime} className="min-w-0">
          <DateTimeField
            title={t('aiChat.paipanFlows.iching.customTimeField')}
            required
            value={getValueAtPath(draft, ['datetime'])}
            onChange={(value) => onChange(['datetime'], value)}
          />
        </div>
      )}
    </PaipanForm>
  );
}

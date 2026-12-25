'use client';

import { OptionPicker, Button } from '@fateclaw/chat-ui/ui';
import { Shuffle } from 'lucide-react';
import { PaipanForm } from '../shared/paipan-form';
import type { PaipanFlowProps } from '../types';
import { useI18n } from '@/lib/i18n';

type TranslateFn = ReturnType<typeof useI18n>['t'];

function BranchField({
  title,
  value,
  onChange,
  emptyLabel,
  required,
}: {
  title: string;
  value: unknown;
  onChange: (value: string | undefined) => void;
  emptyLabel: string;
  required?: boolean;
}) {
  return (
    <OptionPicker
      title={title}
      required={required}
      value={typeof value === 'string' ? value : undefined}
      placeholder={emptyLabel}
      onChange={onChange}
      options={Array.from('子丑寅卯辰巳午未申酉戌亥', (branch) => ({
        value: branch,
        label: branch,
      }))}
    />
  );
}

const LIUREN_RANDOM_SHICHEN_START_HOURS = [
  23, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21,
];

function getRandomLiurenShichenHour(randomNumber?: number): number {
  // 填数字时做稳定映射，方便用户复盘；不填时才真随机抽一个今日时辰。
  const index =
    typeof randomNumber === 'number' && !Number.isNaN(randomNumber)
      ? Math.abs(Math.trunc(randomNumber)) %
        LIUREN_RANDOM_SHICHEN_START_HOURS.length
      : Math.floor(Math.random() * LIUREN_RANDOM_SHICHEN_START_HOURS.length);
  return LIUREN_RANDOM_SHICHEN_START_HOURS[index];
}

function normalizeRandomNumber(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function formatLiurenShichen(hour: unknown, t: TranslateFn): string {
  if (typeof hour !== 'number' || Number.isNaN(hour)) {
    return t('aiChat.paipanFlows.liuren.notDrawn');
  }
  const labels = [
    '子',
    '丑',
    '丑',
    '寅',
    '寅',
    '卯',
    '卯',
    '辰',
    '辰',
    '巳',
    '巳',
    '午',
    '午',
    '未',
    '未',
    '申',
    '申',
    '酉',
    '酉',
    '戌',
    '戌',
    '亥',
    '亥',
    '子',
  ];
  return t('aiChat.paipanFlows.liuren.shichenFormat', {
    branch: labels[hour] ?? '-',
    hour: String(hour).padStart(2, '0'),
  });
}

export function LiurenFlow({
  draft,
  fieldKit,
  helpers,
  onChange,
  onManyChanges,
  finalContent,
}: PaipanFlowProps) {
  const { t } = useI18n();
  const { DateField, TimeField, ChoiceGrid, FieldTextInput } = fieldKit;
  const { getValueAtPath, getCurrentLocalDateParts } = helpers;
  const method =
    getValueAtPath(draft, ['method']) === 'yuejiang' ? 'yuejiang' : 'time';
  const useCurrentTime = getValueAtPath(draft, ['$useCurrentTime']) !== false;
  const timeMode =
    typeof getValueAtPath(draft, ['$liurenTimeMode']) === 'string'
      ? String(getValueAtPath(draft, ['$liurenTimeMode']))
      : useCurrentTime
        ? 'now'
        : 'custom';
  const randomNumber =
    typeof getValueAtPath(draft, ['randomNumber']) === 'number'
      ? Number(getValueAtPath(draft, ['randomNumber']))
      : undefined;
  const selectedHour = getValueAtPath(draft, ['hour']);
  const startDate =
    typeof getValueAtPath(draft, ['solarDate']) === 'string'
      ? String(getValueAtPath(draft, ['solarDate']))
      : '';

  return (
    <PaipanForm finalContent={finalContent}>
      <ChoiceGrid
        title={t('aiChat.paipanFlows.liuren.methodTitle')}
        value={method}
        options={[
          { value: 'time', label: t('aiChat.paipanFlows.liuren.timeMethod') },
          {
            value: 'yuejiang',
            label: t('aiChat.paipanFlows.liuren.ancientMethod'),
          },
        ]}
        onChange={(value) => onChange(['method'], value)}
      />
      {method === 'yuejiang' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <BranchField
              title={t('aiChat.paipanFlows.liuren.yueJiang')}
              required
              emptyLabel={t('aiChat.paipanFlows.liuren.selectBranch')}
              value={getValueAtPath(draft, ['yueJiang'])}
              onChange={(value) => onChange(['yueJiang'], value)}
            />
            <BranchField
              title={t('aiChat.paipanFlows.liuren.shiChen')}
              required
              emptyLabel={t('aiChat.paipanFlows.liuren.selectBranch')}
              value={getValueAtPath(draft, ['shiChen'])}
              onChange={(value) => onChange(['shiChen'], value)}
            />
          </div>
          <FieldTextInput
            title={t('aiChat.paipanFlows.liuren.riGanZhi')}
            required
            value={String(getValueAtPath(draft, ['riGanZhi']) ?? '')}
            placeholder={t('aiChat.paipanFlows.liuren.riGanZhiPlaceholder')}
            onChange={(value) =>
              onChange(['riGanZhi'], value?.trim() || undefined)
            }
          />
          <BranchField
            title={t('aiChat.paipanFlows.liuren.yueLing')}
            emptyLabel={t('aiChat.paipanFlows.liuren.deriveYueLing')}
            value={getValueAtPath(draft, ['yueLing'])}
            onChange={(value) => onChange(['yueLing'], value)}
          />
        </div>
      ) : (
        <>
          <ChoiceGrid
            title={t('aiChat.paipanFlows.liuren.timeTitle')}
            value={timeMode}
            options={[
              {
                value: 'now',
                label: t('letfate.now'),
                hint: t('aiChat.paipanFlows.liuren.nowHint'),
              },
              {
                value: 'random',
                label: t('letfate.random'),
                hint: t('aiChat.paipanFlows.liuren.randomHint'),
              },
              {
                value: 'custom',
                label: t('letfate.custom'),
                hint: t('aiChat.paipanFlows.liuren.customHint'),
              },
            ]}
            onChange={(value) => {
              if (value === 'now') {
                onManyChanges([
                  { path: ['$liurenTimeMode'], value: 'now' },
                  { path: ['timeMode'], value: undefined },
                  { path: ['$useCurrentTime'], value: true },
                  { path: ['solarDate'], value: undefined },
                  { path: ['hour'], value: undefined },
                  { path: ['minute'], value: undefined },
                  { path: ['randomNumber'], value: undefined },
                ]);
                return;
              }
              const now = getCurrentLocalDateParts();
              if (value === 'random') {
                onManyChanges([
                  { path: ['$liurenTimeMode'], value: 'random' },
                  { path: ['timeMode'], value: 'random' },
                  { path: ['$useCurrentTime'], value: false },
                  { path: ['solarDate'], value: now.date },
                  {
                    path: ['hour'],
                    value: getRandomLiurenShichenHour(randomNumber),
                  },
                  { path: ['minute'], value: 0 },
                ]);
                return;
              }
              onManyChanges([
                { path: ['$liurenTimeMode'], value: 'custom' },
                { path: ['timeMode'], value: 'custom' },
                { path: ['$useCurrentTime'], value: false },
                { path: ['randomNumber'], value: undefined },
                {
                  path: ['solarDate'],
                  value:
                    typeof getValueAtPath(draft, ['solarDate']) === 'string'
                      ? getValueAtPath(draft, ['solarDate'])
                      : now.date,
                },
                {
                  path: ['hour'],
                  value:
                    typeof getValueAtPath(draft, ['hour']) === 'number'
                      ? getValueAtPath(draft, ['hour'])
                      : now.hour,
                },
                {
                  path: ['minute'],
                  value:
                    typeof getValueAtPath(draft, ['minute']) === 'number'
                      ? getValueAtPath(draft, ['minute'])
                      : now.minute,
                },
              ]);
            }}
          />

          {timeMode === 'random' && (
            <div className="space-y-3">
              <FieldTextInput
                title={t('aiChat.paipanFlows.liuren.randomNumber')}
                description={t(
                  'aiChat.paipanFlows.liuren.randomNumberDescription',
                )}
                value={randomNumber === undefined ? '' : String(randomNumber)}
                placeholder={t(
                  'aiChat.paipanFlows.liuren.randomNumberPlaceholder',
                )}
                onChange={(value) => {
                  const now = getCurrentLocalDateParts();
                  const nextRandomNumber = normalizeRandomNumber(value);
                  onManyChanges([
                    { path: ['randomNumber'], value: nextRandomNumber },
                    { path: ['timeMode'], value: 'random' },
                    { path: ['solarDate'], value: now.date },
                    {
                      path: ['hour'],
                      value: getRandomLiurenShichenHour(nextRandomNumber),
                    },
                    { path: ['minute'], value: 0 },
                  ]);
                }}
              />
              <div className="flex flex-col gap-2 rounded-xl border border-hairline bg-surface-card px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="text-[11px] font-medium text-muted">
                    {t('aiChat.paipanFlows.liuren.selectedShichen')}
                  </div>
                  <div className="mt-1 text-[14px] font-semibold text-ink">
                    {startDate || getCurrentLocalDateParts().date} ·{' '}
                    {formatLiurenShichen(selectedHour, t)}
                  </div>
                </div>
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => {
                    const now = getCurrentLocalDateParts();
                    onManyChanges([
                      { path: ['randomNumber'], value: undefined },
                      { path: ['timeMode'], value: 'random' },
                      { path: ['solarDate'], value: now.date },
                      { path: ['hour'], value: getRandomLiurenShichenHour() },
                      { path: ['minute'], value: 0 },
                    ]);
                  }}
                >
                  <Shuffle size={14} />
                  {t('aiChat.paipanFlows.liuren.reroll')}
                </Button>
              </div>
            </div>
          )}

          {!useCurrentTime && (
            <>
              <DateField
                title={t('aiChat.paipanFlows.liuren.dateTitle')}
                required
                value={startDate}
                onChange={(value) => onChange(['solarDate'], value)}
              />

              <TimeField
                title={t('aiChat.paipanFlows.liuren.timeFieldTitle')}
                required
                hour={getValueAtPath(draft, ['hour'])}
                minute={getValueAtPath(draft, ['minute'])}
                onChange={(next) =>
                  onManyChanges([
                    { path: ['hour'], value: next.hour },
                    { path: ['minute'], value: next.minute ?? 0 },
                  ])
                }
              />
            </>
          )}
        </>
      )}
    </PaipanForm>
  );
}

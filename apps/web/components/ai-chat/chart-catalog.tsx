'use client';

import { useState } from 'react';
import { Button, ActionRow, ChartGlyph } from '@fateclaw/chat-ui/ui';
import { Layers, RefreshCw } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import type { PaipanCatalogItem } from '@/features/paipan/api';

const order = [
  'iching',
  'qimen',
  'bazi',
  'ziwei',
  'meihua',
  'liuren',
  'jingzhan',
];
function keyOf(item: PaipanCatalogItem) {
  return item.skill.replace(/-paipan$/, '');
}
export function chartLabel(
  item: PaipanCatalogItem,
  t: ReturnType<typeof useI18n>['t'],
) {
  const key = keyOf(item);
  return order.includes(key) ? t('letfate.' + key) : item.name;
}
function rank(item: PaipanCatalogItem) {
  const n = order.indexOf(keyOf(item));
  return n === -1 ? order.length : n;
}
export function ChartCatalog({
  catalog,
  onChoose,
  onPaste,
  memoryToggle,
  onPair,
  onBoards,
  onReload,
}: {
  catalog: PaipanCatalogItem[];
  onChoose: (item: PaipanCatalogItem) => void;
  onPaste?: () => void;
  memoryToggle?: React.ReactNode;
  onPair?: (pair: [string, string], title: string) => void;
  onBoards?: () => void;
  onReload?: () => void;
}) {
  const { t } = useI18n();
  const [choices, setChoices] = useState<[string, string]>(['', '']);
  return (
    <div className="lf-catalog">
      {catalog.length === 0 && (
        <div className="col-span-full text-sm text-muted" role="status">
          {t('aiChat.paipanSheet.noSystems')}
          {onReload && (
            <ActionRow icon={<RefreshCw size={17} />} onClick={onReload}>
              {t('letfate.reload')}
            </ActionRow>
          )}
        </div>
      )}
      {[...catalog]
        .sort((a, b) => rank(a) - rank(b))
        .map((item) => (
          <ActionRow
            key={item.skill}
            icon={<ChartGlyph skill={item.skill} />}
            onClick={() => onChoose(item)}
          >
            {chartLabel(item, t)}
          </ActionRow>
        ))}
      {onPaste && (
        <ActionRow icon={<ChartGlyph skill="paste" />} onClick={onPaste}>
          {t('letfate.paste')}
        </ActionRow>
      )}
      {memoryToggle}
      {onPair && catalog.length > 0 && (
        <details className="col-span-full rounded-xl bg-surface-soft px-3 py-2 text-sm">
          <summary className="cursor-pointer py-1.5 font-medium">
            同轮新建两张盘
          </summary>
          <p className="mb-2 text-xs leading-relaxed text-muted">
            选好盘种后，在消息中分别写明两组参数。相同输入只生成一张。发送后按本轮用量扣积分。
          </p>
          <div className="mb-3 grid grid-cols-2 gap-3">
            {choices.map((value, i) => (
              <label key={i} className="min-w-0">
                {i ? '乙盘' : '甲盘'}
                <select
                  className="mt-1 block w-full rounded-lg border border-hairline bg-surface-card p-2"
                  value={value}
                  onChange={(e) =>
                    setChoices(
                      i
                        ? [choices[0], e.target.value]
                        : [e.target.value, choices[1]],
                    )
                  }
                >
                  <option value="">请选择</option>
                  {catalog.map((item) => (
                    <option key={item.skill} value={item.skill}>
                      {chartLabel(item, t)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <Button
            size="sm"
            disabled={
              !choices.every((value) => catalog.some((c) => c.skill === value))
            }
            onClick={() =>
              onPair(
                choices,
                choices
                  .map((value) =>
                    chartLabel(
                      catalog.find((c) => c.skill === value)!,
                      t,
                    ),
                  )
                  .join(' / '),
              )
            }
          >
            带入提问
          </Button>
        </details>
      )}
      {onBoards && (
        <ActionRow
          className="lf-existing"
          icon={<Layers size={20} strokeWidth={1.65} />}
          onClick={onBoards}
        >
          {t('letfate.choose')}
        </ActionRow>
      )}
    </div>
  );
}

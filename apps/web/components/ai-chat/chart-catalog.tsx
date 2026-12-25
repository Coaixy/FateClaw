'use client';

import { ActionRow, ChartGlyph } from '@fateclaw/chat-ui/ui';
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
  onBoards,
  onReload,
}: {
  catalog: PaipanCatalogItem[];
  onChoose: (item: PaipanCatalogItem) => void;
  onPaste?: () => void;
  onBoards?: () => void;
  onReload?: () => void;
}) {
  const { t } = useI18n();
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
        .map((item, index) => (
          <ActionRow
            key={item.skill}
            style={{ animationDelay: Math.min(7, index) * 16 + 'ms' }}
            icon={<ChartGlyph skill={item.skill} />}
            onClick={() => onChoose(item)}
          >
            {chartLabel(item, t)}
          </ActionRow>
        ))}
      {onPaste && (
        <ActionRow
          style={{ animationDelay: Math.min(7, catalog.length) * 16 + 'ms' }}
          icon={<ChartGlyph skill="paste" />}
          onClick={onPaste}
        >
          {t('letfate.paste')}
        </ActionRow>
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

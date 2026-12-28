'use client';

import { ActionRow, ChartGlyph } from '@fateclaw/chat-ui/ui';
import { Layers, RefreshCw, SlidersHorizontal } from 'lucide-react';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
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
  onTurnOptions,
  onReload,
}: {
  catalog: PaipanCatalogItem[];
  onChoose: (item: PaipanCatalogItem) => void;
  onPaste?: () => void;
  onBoards?: () => void;
  onTurnOptions?: () => void;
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
      {(onBoards || onTurnOptions) && (
        <div className="lf-catalog-actions">
          {onBoards && (
            <ActionRow
              className="lf-existing"
              icon={<Layers size={20} strokeWidth={1.65} />}
              onClick={onBoards}
            >
              {t('letfate.library')}
            </ActionRow>
          )}
          {onTurnOptions && (
            <ActionRow
              className="lf-existing"
              icon={<SlidersHorizontal size={19} />}
              onClick={onTurnOptions}
            >
              {t('letfate.turnOptions')}
            </ActionRow>
          )}
        </div>
      )}
    </div>
  );
}

'use client';

import { ActionRow } from '@fateclaw/chat-ui/ui';
import {
  ClipboardPaste,
  Layers,
  RefreshCw,
  type LucideIcon,
  Compass,
  Columns4,
  Flower2,
  Orbit,
  Sparkles,
  BookOpen,
  Grid3X3,
} from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import type { PaipanCatalogItem } from '@/features/paipan/api';

const methods = new Map<string, LucideIcon>([
  ['iching', Layers],
  ['qimen', Compass],
  ['bazi', Columns4],
  ['ziwei', Orbit],
  ['meihua', Flower2],
  ['liuren', Grid3X3],
  ['jingzhan', BookOpen],
]);
const order = [...methods.keys()];
function keyOf(item: PaipanCatalogItem) {
  return item.skill.replace(/-paipan$/, '');
}
export function chartLabel(
  item: PaipanCatalogItem,
  t: ReturnType<typeof useI18n>['t'],
) {
  const key = keyOf(item);
  return methods.has(key) ? t('letfate.' + key) : item.name;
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
        .map((item) => {
          const Icon = methods.get(keyOf(item)) ?? Sparkles;
          return (
            <ActionRow
              key={item.skill}
              icon={
                item.skill === 'iching-paipan' ? (
                  <svg
                    width="21"
                    height="21"
                    viewBox="0 0 24 24"
                    strokeWidth="1.65"
                    stroke="currentColor"
                    strokeLinecap="round"
                  >
                    <path d="M3 5h18M3 10h7m4 0h7M3 15h18M3 20h7m4 0h7" />
                  </svg>
                ) : (
                  <Icon size={21} strokeWidth={1.65} />
                )
              }
              onClick={() => onChoose(item)}
            >
              {chartLabel(item, t)}
            </ActionRow>
          );
        })}
      {onPaste && (
        <ActionRow
          icon={<ClipboardPaste size={20} strokeWidth={1.65} />}
          onClick={onPaste}
        >
          {t('letfate.paste')}
        </ActionRow>
      )}
      {onBoards && (
        <ActionRow
          icon={<Layers size={20} strokeWidth={1.65} />}
          onClick={onBoards}
        >
          {t('letfate.choose')}
        </ActionRow>
      )}
    </div>
  );
}

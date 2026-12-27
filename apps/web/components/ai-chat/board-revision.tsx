import type { SkillContextEntryDto } from '@fateclaw/contracts/chat';
import { castMethodName } from '@fateclaw/contracts/chat';
import { PAIPAN_SHEET_HELPERS as fields } from './paipan-sheet-helpers';
const names: Record<string, string> = {
  solarDate: '公历日期',
  gender: '性别',
  hour: '小时',
  minute: '分钟',
  method: '方式',
  yao: '爻码',
  coinTosses: '铜钱',
  datetime: '时间',
  numbers: '报数',
  timeMode: '时辰方式',
  panType: '盘式',
  randomNumber: '随机数',
  upper: '上卦',
  lower: '下卦',
  moving: '动爻',
};
function value(key: string, v: unknown) {
  if (v === undefined) return '—';
  if (key === 'method' && castMethodName(v)) return castMethodName(v);
  return typeof v === 'object'
    ? JSON.stringify(v)
    : fields.getOptionLabel(key, v);
}
export function BoardRevision({
  before,
  entry,
  open,
}: {
  before?: Record<string, unknown>;
  entry: SkillContextEntryDto;
  open?: (id: string) => void;
}) {
  const rev = entry.revision;
  if (!rev) return null;
  return (
    <section className="mb-3 rounded-xl bg-surface-soft p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>第 {rev.generation} 版 · 参数变化</strong>
        {open && (
          <button
            type="button"
            onClick={() => open(rev.parentId)}
            className="py-1 text-primary"
          >
            查看上一版 ›
          </button>
        )}
      </div>
      {!before && (
        <p className="text-xs text-muted">上一版没有可用的参数记录。</p>
      )}
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs leading-relaxed">
        {rev.changed.map((k) => (
          <div key={k} className="contents">
            <dt className="text-muted">
              {fields.getFieldCopy(k, names[k] ?? k).label}
            </dt>
            <dd className="break-all">
              {value(k, before?.[k])} → {value(k, entry.chartInput?.[k])}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

import { boardIdentity } from '@fateclaw/contracts/chat';
import { ChevronRight } from 'lucide-react';
import { ChartGlyph } from '../ui/chart-glyph';

function calendarDetail(skill: string, raw: unknown) {
  const d = raw as
    | {
        ganZhiMonth?: { gz?: string };
        ganZhiDay?: { gz?: string };
        dayKong?: string;
        干支?: string;
        值符值使?: { 值符星宫?: string[]; 值使门宫?: string[] };
      }
    | undefined;
  const text = (x: unknown) => (typeof x === 'string' ? x : '');
  if (skill === 'qimen-paipan') {
    const pair = (p: unknown) =>
      Array.isArray(p) && p.length === 2 && p.every(text) ? p.join(' · ') : '';
    return [
      text(d?.干支),
      pair(d?.值符值使?.值符星宫),
      pair(d?.值符值使?.值使门宫),
    ]
      .filter(Boolean)
      .join('　');
  }
  if (skill !== 'iching-paipan') return '';
  const month = text(d?.ganZhiMonth?.gz),
    day = text(d?.ganZhiDay?.gz),
    empty = text(d?.dayKong);
  return [month && month + '月', day && day + '日', empty && '旬空 ' + empty]
    .filter(Boolean)
    .join(' ');
}
export function chartSummary(skill: string, raw: unknown, title: string) {
  const identity = boardIdentity(skill, raw, title);
  const code = (raw as { yaoString?: unknown } | null)?.yaoString;
  return {
    title: identity.title,
    detail: [
      identity.detail,
      calendarDetail(skill, raw) ||
        (typeof code === 'string' && /^[6789]{6}$/.test(code) ? code : ''),
      identity.chart_time,
    ]
      .filter(Boolean)
      .join(' · '),
    yao: typeof code === 'string' && /^[6789]{6}$/.test(code) ? code : '',
  };
}

export function ChartSummary({
  skill,
  info,
  onOpen,
}: {
  skill: string;
  info: ReturnType<typeof chartSummary>;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={onOpen}
      className="lf-chart"
    >
      <span className="lf-symbol" aria-hidden="true">
        {info.yao ? (
          Array.from(info.yao)
            .reverse()
            .map((value, index) => (
              <i
                key={index}
                data-yin={Number(value) % 2 === 0}
                data-moving={value === '6' || value === '9'}
                style={{ animationDelay: index * 22 + 'ms' }}
              />
            ))
        ) : (
          <ChartGlyph skill={skill} />
        )}
      </span>
      <span className="lf-chart-heading">
        <strong>{info.title}</strong>
        {info.detail && <small>{info.detail}</small>}
      </span>
      <ChevronRight size={18} strokeWidth={1.65} aria-hidden="true" />
    </button>
  );
}

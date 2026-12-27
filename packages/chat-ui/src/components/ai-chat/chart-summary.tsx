import { boardIdentity } from '@fateclaw/contracts/chat';
import { ChevronRight } from 'lucide-react';
import { ChartGlyph } from '../ui/chart-glyph';
import { useI18n } from '../../lib/i18n';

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
export function chartSource(skill: string, raw: unknown, title?: string) {
  const code = (raw as { yaoString?: unknown } | null)?.yaoString;
  return {
    ...boardIdentity(skill, raw, title),
    skill,
    yao: typeof code === 'string' && /^[6789]{6}$/.test(code) ? code : '',
  };
}

export type ChartSource = ReturnType<typeof chartSource>;

export function chartSummary(skill: string, raw: unknown, title: string) {
  const identity = chartSource(skill, raw, title);
  return {
    title: identity.title,
    detail: [
      identity.detail,
      calendarDetail(skill, raw) || identity.yao,
      identity.chart_time,
    ]
      .filter(Boolean)
      .join(' · '),
    yao: identity.yao,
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
      <ChartSymbol skill={skill} yao={info.yao} />
      <span className="lf-chart-heading">
        <strong>{info.title}</strong>
        {info.detail && <small>{info.detail}</small>}
      </span>
      <ChevronRight size={18} strokeWidth={1.65} aria-hidden="true" />
    </button>
  );
}

function ChartSymbol({ skill, yao }: { skill: string; yao?: string }) {
  return (
    <span className="lf-symbol" aria-hidden="true">
      {yao ? (
        Array.from(yao)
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
  );
}

export function BoardReference({
  source,
  position,
  onOpen,
}: {
  source?: ChartSource;
  position?: number;
  onOpen: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="lf-chart lf-basis"
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      <span className="sr-only">{t('letfate.boardBasis')} </span>
      <ChartSymbol skill={source?.skill ?? ''} yao={source?.yao} />
      <span className="lf-chart-heading">
        <strong>
          {position !== undefined && (
            <span className="lf-basis-position">
              {position === 0
                ? t('letfate.firstBoard')
                : position === 1
                  ? t('letfate.secondBoard')
                  : position + 1}
            </span>
          )}
          {source?.title || t('letfate.original')}
        </strong>
        {(source?.detail || source?.chart_time) && (
          <span className="lf-basis-detail">
            {source.detail && <span>{source.detail}</span>}
            {source.chart_time && (
              <span className="lf-basis-time">{source.chart_time}</span>
            )}
          </span>
        )}
      </span>
      <ChevronRight size={18} strokeWidth={1.65} aria-hidden="true" />
    </button>
  );
}

import { hexagramName } from '../../utils/chart/iching-utils';
import { ChevronRight } from 'lucide-react';
import { ChartGlyph } from '../ui/chart-glyph';

type Fields = Record<string, unknown>;
const record = (x: unknown): Fields =>
  x && typeof x === 'object' && !Array.isArray(x) ? (x as Fields) : {};
const text = (x: unknown) => (typeof x === 'string' ? x : '');
export function chartSummary(skill: string, raw: unknown, title: string) {
  const data = record(raw);
  const yao = text(data.yaoString);
  if (
    (skill === 'iching-paipan' || skill === 'jingzhan-paipan') &&
    /^[6789]{6}$/.test(yao)
  ) {
    const start = hexagramName(data.benGua),
      end = hexagramName(data.zhiGua);
    const moving = Array.from(yao).flatMap((v, i) =>
      v === '6' || v === '9' ? ['初二三四五上'[i] + '爻'] : [],
    );
    const month = text(record(data.ganZhiMonth).gz);
    const day = text(record(data.ganZhiDay).gz);
    const calendar = [
      month && month + '月',
      day && day + '日',
      text(data.dayKong) && '旬空 ' + data.dayKong,
    ]
      .filter(Boolean)
      .join(' ');
    return {
      title: start
        ? end && end !== start
          ? start + ' → ' + end
          : start
        : title,
      yao,
      detail:
        skill === 'iching-paipan' && calendar
          ? [calendar, moving.length ? moving.length + ' 爻动' : '静卦'].join(
              ' · ',
            )
          : [title, skill === 'jingzhan-paipan' && moving.join('、'), yao]
              .filter(Boolean)
              .join(' · '),
    };
  }
  if (skill === 'qimen-paipan' && text(data.排局)) {
    const markers = record(data.值符值使);
    const star = markers.值符星宫,
      door = markers.值使门宫;
    const label = (pair: unknown) =>
      Array.isArray(pair) && pair.length === 2 && pair.every((x) => text(x))
        ? pair.join(' · ')
        : '';
    return {
      title: [text(data.盘式), text(data.排局)].filter(Boolean).join(' · '),
      detail: [text(data.干支), label(star), label(door)]
        .filter(Boolean)
        .join('　'),
      yao: '',
    };
  }
  return { title, detail: '', yao: '' };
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

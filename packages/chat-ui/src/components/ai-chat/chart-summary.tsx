import { ChevronRight } from 'lucide-react';
import { ChartGlyph } from '../ui/chart-glyph';

type Fields = Record<string, unknown>;
const record = (x: unknown): Fields =>
  x && typeof x === 'object' && !Array.isArray(x) ? (x as Fields) : {};
const text = (x: unknown) => (typeof x === 'string' ? x : '');
const trigram: Record<string, string> = {
  '111': '天',
  '110': '泽',
  '101': '火',
  '100': '雷',
  '011': '风',
  '010': '水',
  '001': '山',
  '000': '地',
};

function nameOf(raw: unknown) {
  const { guaName, yaoList } = record(raw);
  if (!Array.isArray(yaoList) || yaoList.length !== 6 || !text(guaName))
    return text(guaName);
  const lines = yaoList
    .map((line) => Number(record(line).yaoValue) % 2)
    .join('');
  const upper = trigram[lines.slice(3)],
    lower = trigram[lines.slice(0, 3)];
  if (!upper || !lower || text(guaName).length > 2) return text(guaName);
  return upper === lower ? guaName + '为' + upper : upper + lower + guaName;
}

export function chartSummary(skill: string, raw: unknown, title: string) {
  const data = record(raw);
  const yao = text(data.yaoString);
  if (
    (skill === 'iching-paipan' || skill === 'jingzhan-paipan') &&
    /^[6789]{6}$/.test(yao)
  ) {
    const start = nameOf(data.benGua),
      end = nameOf(data.zhiGua);
    const moving = Array.from(yao).flatMap((v, i) =>
      v === '6' || v === '9' ? ['初二三四五上'[i] + '爻'] : [],
    );
    return {
      title: start
        ? end && end !== start
          ? start + ' → ' + end
          : start
        : title,
      yao,
      detail: [title, moving.join('、'), yao].filter(Boolean).join(' · '),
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

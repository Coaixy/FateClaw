'use client';

import { CHART } from './chart-theme';

type MeihuaLineValue = 'yin' | 'yang';

interface MeihuaTrigram {
  name?: string;
  nature?: string;
  element?: string;
}

interface MeihuaHexagram {
  fullName?: string;
  name?: string;
  lines?: readonly MeihuaLineValue[];
  upperTrigram?: MeihuaTrigram;
  lowerTrigram?: MeihuaTrigram;
}

interface MeihuaDateTime {
  text?: string;
}

interface MeihuaPillar {
  name?: string;
}

interface MeihuaTimeInfo {
  solar?: MeihuaDateTime;
  lunar?: MeihuaDateTime;
  ganzhi?: {
    year?: MeihuaPillar;
    month?: MeihuaPillar;
    day?: MeihuaPillar;
    hour?: MeihuaPillar;
  };
  dayVoidBranches?: Array<{ name?: string }>;
}

interface MeihuaData {
  method?: string;
  mainHexagram?: MeihuaHexagram;
  mutualHexagram?: MeihuaHexagram;
  changedHexagram?: MeihuaHexagram;
  oppositeHexagram?: MeihuaHexagram;
  reversedHexagram?: MeihuaHexagram;
  source?: { method?: string; numbers?: { upper?: number; lower?: number } };
  time?: MeihuaTimeInfo;
}

const METHOD_LABELS: Record<string, string> = {
  time: '时间起卦',
  counts: '数值起卦',
  trigrams: '指定上下卦',
};

const COUNT_LABELS: Record<string, string> = {
  number: '报数',
  word: '字数',
  sound: '声音',
  object: '物数',
  direction: '方位',
  external: '外应',
};

const ELEMENT_LABELS: Record<string, string> = {
  wood: '木',
  fire: '火',
  earth: '土',
  metal: '金',
  water: '水',
};

function formatMethod(data: MeihuaData) {
  const { method, source, mainHexagram } = data;
  if (!method) return;
  const label = METHOD_LABELS[method] ?? method;
  if (method === 'counts') {
    const numbers = source?.numbers;
    const kind = COUNT_LABELS[source?.method ?? ''];
    return [
      kind ?? label,
      numbers?.upper != null && numbers.lower != null
        ? [numbers.upper, numbers.lower].join('、')
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
  }
  if (method === 'trigrams') {
    return [
      label,
      mainHexagram?.upperTrigram?.name,
      mainHexagram?.lowerTrigram?.name,
    ]
      .filter(Boolean)
      .join(' · ');
  }
  return label;
}

function formatElement(element?: string): string | undefined {
  if (!element) return undefined;
  return ELEMENT_LABELS[element] ?? element;
}

function formatTrigram(trigram?: MeihuaTrigram): string {
  if (!trigram?.name) return '-';
  const element = formatElement(trigram.element);
  return `${trigram.name}${element ?? ''}`;
}

function formatPillars(time?: MeihuaTimeInfo): string | undefined {
  const values = [
    time?.ganzhi?.year?.name,
    time?.ganzhi?.month?.name,
    time?.ganzhi?.day?.name,
    time?.ganzhi?.hour?.name,
  ].filter(Boolean);
  return values.length > 0 ? values.join(' ') : undefined;
}

function HexagramColumn({
  label,
  hexagram,
}: {
  label: string;
  hexagram?: MeihuaHexagram;
}) {
  return (
    <div className="plum-column">
      <strong>{hexagram?.fullName ?? hexagram?.name ?? '—'}</strong>
      <span>
        {formatTrigram(hexagram?.upperTrigram)} /{' '}
        {formatTrigram(hexagram?.lowerTrigram)}
      </span>
      <div className="plum-lines" aria-hidden="true">
        {hexagram?.lines
          ?.slice()
          .reverse()
          .map((line, index) => (
            <i key={index} data-line={line} className={CHART.line} />
          ))}
      </div>
      <b>{label}</b>
    </div>
  );
}

export default function MeihuaChart({ data }: { data: MeihuaData }) {
  const {
    mainHexagram,
    mutualHexagram,
    changedHexagram,
    oppositeHexagram,
    reversedHexagram,
    time,
  } = data;
  if (!mainHexagram?.lines?.length || !changedHexagram?.lines?.length) {
    return (
      <div className="py-6 text-center text-sm text-muted">梅花盘数据为空</div>
    );
  }
  const method = formatMethod(data);
  const pillars = formatPillars(time);
  const dayVoid = time?.dayVoidBranches
    ?.map((branch) => branch.name)
    .filter(Boolean)
    .join('、');
  return (
    <div className="reading-board plum-board">
      <dl className="plum-meta">
        {(time?.solar?.text || time?.lunar?.text) && (
          <div className="plum-time">
            <dt>时间</dt>
            <dd>
              {time.solar?.text && <span>{time.solar.text}</span>}
              {time.lunar?.text && <span>{time.lunar.text}</span>}
            </dd>
          </div>
        )}
        {pillars && (
          <div>
            <dt>四柱</dt>
            <dd>{pillars}</dd>
          </div>
        )}
        {dayVoid && (
          <div>
            <dt>空亡</dt>
            <dd>{dayVoid}</dd>
          </div>
        )}
        {method && (
          <div className="plum-method">
            <dt>起卦方式</dt>
            <dd>{method}</dd>
          </div>
        )}
      </dl>
      <div className="plum-hexagrams">
        <HexagramColumn label="本卦" hexagram={mainHexagram} />
        <HexagramColumn label="互卦" hexagram={mutualHexagram} />
        <HexagramColumn label="变卦" hexagram={changedHexagram} />
        <HexagramColumn label="错卦" hexagram={oppositeHexagram} />
        <HexagramColumn label="综卦" hexagram={reversedHexagram} />
      </div>
    </div>
  );
}

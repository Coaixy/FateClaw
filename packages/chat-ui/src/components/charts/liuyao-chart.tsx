'use client';

import { useId, useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  getShiYingLabel,
  hexagramName,
  isYang,
  type IchingGua,
  type IchingYao,
} from '../../utils/chart/iching-utils';
import { ChartDetails } from './chart-details';

interface GanZhi {
  tian?: string;
  di?: string;
  gz?: string;
}

interface LiuyaoData {
  method?: string;
  queryTime?: {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute?: number;
  };
  yaoString?: string;
  benGua: IchingGua;
  zhiGua: IchingGua;
  huGua?: IchingGua;
  ganZhiYear?: GanZhi;
  ganZhiMonth?: GanZhi;
  ganZhiDay?: GanZhi;
  ganZhiHour?: GanZhi;
  solarTerm?: string;
  dayKong?: string;
  hourKong?: string;
  monthJian?: string;
  shenSha?: ShenShaData;
}

type ShenShaData = Record<string, string[] | undefined>;

const METHOD_LABEL: Record<string, string> = {
  dayan: '大衍筮法',
  lueshifa: '略筮法',
  manual: '指定爻值',
  three: '三数起卦',
  array: '数字起卦',
  time: '时间起卦',
};

function formatMethod(method?: string): string {
  if (!method) return '';
  // 后端保留英文 method code，盘面展示时转成中文，避免 lueshifa 这类内部值破坏视觉一致性。
  return METHOD_LABEL[method] ?? method;
}

function formatShenShaItems(shenSha?: ShenShaData) {
  if (!shenSha) return [];

  return Object.entries(shenSha)
    .map(([name, value]) => {
      const target = value?.filter(Boolean).join('·') ?? '';
      return target ? { name, target } : null;
    })
    .filter((item): item is { name: string; target: string } => Boolean(item));
}

function GuaHeading({ label, gua }: { label: string; gua: IchingGua }) {
  return (
    <div>
      <strong>
        <span className="sr-only">{label}</span>
        {hexagramName(gua)}
      </strong>
      <small>
        {[
          gua.palace && gua.palace + '宫' + (gua.palaceWuXing ?? ''),
          gua.palaceLevel,
        ]
          .filter(Boolean)
          .join(' · ')}
      </small>
    </div>
  );
}

function LineCell({
  yao,
  mark,
  transformed = false,
}: {
  yao: IchingYao;
  mark?: string;
  transformed?: boolean;
}) {
  const role = transformed ? '' : getShiYingLabel(yao.shiYing);
  const yang = isYang(yao.yaoValue);
  return (
    <span className="six-cell" data-transformed={transformed}>
      <span className="six-symbol">
        {role && <b>{role}</b>}
        <span className="sr-only">
          {yang ? '阳爻' : '阴爻'}
          {mark && '动'}
        </span>
        <i data-yang={yang} aria-hidden="true" />
        {mark && <em aria-hidden="true">{mark}</em>}
      </span>
      <span>
        {yao.liuQin}{' '}
        <span>
          {yao.naJia}
          {yao.wuXing}
        </span>
      </span>
    </span>
  );
}

const LINE_NAMES = { 6: '老阴', 7: '少阳', 8: '少阴', 9: '老阳' } as const;

// These are observable branch relationships, not a strength or outcome judgment.
function calendarNotes(yao: IchingYao, data: LiuyaoData) {
  const branches = '子丑寅卯辰巳午未申酉戌亥';
  const zhi = yao.naJia?.at(-1);
  if (!zhi || !branches.includes(zhi)) return '';
  const opposite = branches[(branches.indexOf(zhi) + 6) % 12];
  const month = (pillar(data.ganZhiMonth) || data.monthJian)?.at(-1);
  const day = pillar(data.ganZhiDay).at(-1);
  return [
    data.dayKong?.includes(zhi) && '旬空',
    month === zhi && '临月建',
    day === zhi && '临日辰',
    month === opposite && '月冲',
    day === opposite && '日冲',
  ]
    .filter(Boolean)
    .join(' · ');
}

function lineDetail(yao: IchingYao) {
  return [
    yao.naYin && '纳音 ' + yao.naYin,
    yao.suiXian && `岁限 ${yao.suiXian.startAge}–${yao.suiXian.endAge}`,
    yao.xingXiu && `星宿 ${yao.xingXiu}`,
    yao.suoBo && `锁泊 ${yao.suoBo}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function pillar(g?: GanZhi) {
  return g?.gz || [g?.tian, g?.di].join('');
}

function castTime(time: LiuyaoData['queryTime']) {
  if (!time?.year || !time.month || !time.day || !Number.isInteger(time.hour))
    return '';
  const two = (n: number) => String(n).padStart(2, '0');
  return `${time.year}.${two(time.month)}.${two(time.day)} ${two(time.hour)}:${two(time.minute ?? 0)}`;
}

function readingRows(data: LiuyaoData) {
  const { benGua, zhiGua } = data;
  // The engine supplies all six lines of the palace's pure hexagram. Only
  // relatives absent from the original hexagram are displayed as 伏神.
  const present = new Set(benGua.yaoList.map((line) => line.liuQin));
  const missing =
    benGua.fuShen?.filter((fu) => fu.fuLiuQin && !present.has(fu.fuLiuQin)) ??
    [];
  const transformed = new Map(
    zhiGua.yaoList.map((line) => [line.position, line]),
  );
  return benGua.yaoList
    .map((line) => {
      const moving = line.yaoValue === 6 || line.yaoValue === 9;
      // Compare by position. The moving line may change the whole trigram's
      // Na Jia, but a static row never acquires a transformed relative.
      const changed = moving ? transformed.get(line.position) : undefined;
      return {
        line,
        changed,
        mark: moving ? (line.yaoValue === 6 ? '×' : '○') : '',
        hidden: missing.filter(
          (fu) => Number(fu.hostPosition) === line.position,
        ),
        adjacent:
          benGua.pangFuShen?.filter(
            (fu) => Number(fu.hostPosition) === line.position,
          ) ?? [],
        verse: benGua.yaoCi?.[line.position - 1],
        calendar: calendarNotes(line, data),
        originalNote: lineDetail(line),
        changedNote: changed && lineDetail(changed),
      };
    })
    .sort((a, b) => b.line.position - a.line.position);
}

export default function LiuyaoChart({ data }: { data: LiuyaoData }) {
  const { benGua, zhiGua, huGua, shenSha, method, yaoString } = data;
  const group = useId();
  if (benGua?.yaoList?.length !== 6 || zhiGua?.yaoList?.length !== 6) {
    return (
      <div className="py-6 text-center text-sm text-muted">六爻盘数据为空</div>
    );
  }
  const gods = formatShenShaItems(shenSha);
  const pillars = [
    pillar(data.ganZhiYear),
    pillar(data.ganZhiMonth) || data.monthJian,
    pillar(data.ganZhiDay),
    pillar(data.ganZhiHour),
  ];
  const rows = readingRows(data);
  const hasHidden = rows.some((row) => row.hidden.length);
  const unchanged = !rows.some((row) => row.mark);
  const hasScripture = Boolean(
    benGua.guaCi || benGua.yaoCi?.length || benGua.tuanCi,
  );
  const meta = [
    castTime(data.queryTime),
    method === 'manual' && yaoString
      ? '爻码 ' + yaoString
      : formatMethod(method),
    data.solarTerm,
  ].filter(Boolean);
  return (
    <div
      className="reading-board six-board"
      data-static={unchanged}
      data-hidden-column={hasHidden}
    >
      {meta.length > 0 && (
        <div className="six-meta">
          {meta.map((value, i) => (
            <span key={i}>{value}</span>
          ))}
        </div>
      )}
      {pillars.some(Boolean) && (
        <dl className="six-pillars">
          {['年柱', '月建', '日辰', '时柱'].map((name, i) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{pillars[i] || '—'}</dd>
            </div>
          ))}
        </dl>
      )}
      {(data.dayKong || data.hourKong || huGua?.guaName) && (
        <div className="six-void">
          {data.dayKong && (
            <span>
              旬空 <b>{data.dayKong}</b>
            </span>
          )}
          {data.hourKong && (
            <span>
              时空 <b>{data.hourKong}</b>
            </span>
          )}
          {huGua?.guaName && (
            <span>
              互卦{' '}
              <b>
                {huGua.guaName}
                {huGua.palace && ' · ' + huGua.palace + '宫'}
              </b>
            </span>
          )}
        </div>
      )}
      <div className="six-grid six-head">
        <span>六神</span>
        {hasHidden && <span>伏神</span>}
        <GuaHeading label={unchanged ? '静卦' : '本卦'} gua={benGua} />
        {!unchanged && <GuaHeading label="变卦" gua={zhiGua} />}
      </div>
      {rows.map(
        ({
          line,
          changed,
          mark,
          hidden,
          adjacent,
          verse,
          calendar,
          originalNote,
          changedNote,
        }) => (
          <details
            key={line.position}
            name={group}
            className="six-line"
            data-artifact-details
            onToggle={(event) => {
              const row = event.currentTarget;
              if (row.open)
                requestAnimationFrame(() => {
                  if (row.open && row.isConnected)
                    row.scrollIntoView({ block: 'nearest' });
                });
            }}
          >
            <summary
              className="six-grid six-row"
              data-moving={!!mark}
              data-lf-line={getShiYingLabel(line.shiYing)}
            >
              <span>{line.liuShou}</span>
              {hasHidden && (
                <span className="six-hidden">
                  {hidden.map((item, i) => (
                    <span key={i}>
                      <span>{item.fuLiuQin}</span>
                      <span>
                        {item.fuNaJia}
                        {item.fuWuXing}
                      </span>
                    </span>
                  ))}
                </span>
              )}
              <LineCell yao={line} mark={mark} />
              {changed && <LineCell yao={changed} transformed />}
              <ChevronDown size={15} aria-hidden="true" />
            </summary>
            <dl className="six-line-info">
              <div>
                <dt>爻值</dt>
                <dd>
                  {line.yaoValue} · {LINE_NAMES[line.yaoValue]}
                </dd>
              </div>
              {calendar && (
                <div>
                  <dt>日月</dt>
                  <dd>{calendar}</dd>
                </div>
              )}
              {originalNote && (
                <div>
                  <dt>本卦</dt>
                  <dd>{originalNote}</dd>
                </div>
              )}
              {changedNote && (
                <div>
                  <dt>化爻</dt>
                  <dd>{changedNote}</dd>
                </div>
              )}
              {hidden.map(
                (item, i) =>
                  item.fuNaYin && (
                    <div key={'fu' + i}>
                      <dt>伏神</dt>
                      <dd>
                        {item.fuLiuQin} {item.fuNaJia}
                        {item.fuWuXing} · 纳音 {item.fuNaYin}
                      </dd>
                    </div>
                  ),
              )}
              {adjacent.map((item, i) => (
                <div key={'pang' + i}>
                  <dt>旁伏</dt>
                  <dd>
                    {item.fuLiuQin} {item.fuNaJia}
                    {item.fuWuXing}
                    {item.fuNaYin && ' · 纳音 ' + item.fuNaYin}
                  </dd>
                </div>
              ))}
              {verse && (
                <div>
                  <dt>爻辞</dt>
                  <dd>{verse}</dd>
                </div>
              )}
            </dl>
          </details>
        ),
      )}
      {gods.length > 0 && (
        <ChartDetails title="神煞">
          <dl className="six-gods">
            {gods.map((item) => (
              <div key={item.name}>
                <dt>{item.name}</dt>
                <dd>{item.target}</dd>
              </div>
            ))}
          </dl>
        </ChartDetails>
      )}
      {hasScripture && (
        <ChartDetails title="卦爻辞 · 彖辞">
          <div className="px-4 pb-4 space-y-4 text-sm text-body leading-relaxed">
            <ScriptureBlock label="本卦" gua={benGua} />
          </div>
        </ChartDetails>
      )}
    </div>
  );
}

function ScriptureBlock({ label, gua }: { label: string; gua: IchingGua }) {
  const movingSet = useMemo(
    () =>
      new Set(
        (gua.yaoList ?? []).filter((y) => y.isMoving).map((y) => y.position),
      ),
    [gua.yaoList],
  );

  return (
    <div className="space-y-2">
      <div className="flex items-baseline gap-1.5 pt-1 border-t border-hairline-soft">
        <span className="text-[13px] text-chart-earth font-medium whitespace-nowrap">
          {label}
        </span>
        <span className="text-ink font-semibold">{gua.guaName ?? '-'}</span>
        {gua.palace && (
          <span className="text-[13px] text-muted-soft">({gua.palace}宫)</span>
        )}
      </div>

      {gua.guaCi && (
        <p className="text-body">
          <span className="text-muted mr-1">卦辞</span>
          {gua.guaCi}
        </p>
      )}

      {gua.yaoCi && gua.yaoCi.length > 0 && (
        <ul className="space-y-1">
          {gua.yaoCi.map((line, idx) => {
            const pos = idx + 1; // 爻辞索引 0..5 → 爻位 1..6
            const isMoving = movingSet.has(pos);
            return (
              <li
                key={idx}
                className={`flex gap-1.5 ${isMoving ? 'text-ink font-medium' : 'text-body'}`}
              >
                {isMoving && (
                  <span className="shrink-0 text-[13px] text-ink mt-[1px]">
                    ●
                  </span>
                )}
                <span className="flex-1">{line}</span>
              </li>
            );
          })}
        </ul>
      )}

      {gua.tuanCi && (
        <div>
          <div className="text-[13px] text-muted mb-0.5">彖辞</div>
          <p className="text-body leading-relaxed">{gua.tuanCi}</p>
        </div>
      )}
    </div>
  );
}

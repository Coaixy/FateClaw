'use client';

import React, { useEffect, useState } from 'react';
import { CHART, WUXING_TEXT } from './chart-theme';

// ============ 浅色纸盘五行配色 ============
const STEM_WUXING: Record<string, string> = {
  甲: '木',
  乙: '木',
  丙: '火',
  丁: '火',
  戊: '土',
  己: '土',
  庚: '金',
  辛: '金',
  壬: '水',
  癸: '水',
};

const BRANCH_WUXING: Record<string, string> = {
  子: '水',
  丑: '土',
  寅: '木',
  卯: '木',
  辰: '土',
  巳: '火',
  午: '火',
  未: '土',
  申: '金',
  酉: '金',
  戌: '土',
  亥: '水',
};

const STEM_POLARITY: Record<string, '阳' | '阴'> = {
  甲: '阳',
  乙: '阴',
  丙: '阳',
  丁: '阴',
  戊: '阳',
  己: '阴',
  庚: '阳',
  辛: '阴',
  壬: '阳',
  癸: '阴',
};

const BRANCH_MAIN_STEM: Record<string, string> = {
  子: '癸',
  丑: '己',
  寅: '甲',
  卯: '乙',
  辰: '戊',
  巳: '丙',
  午: '丁',
  未: '己',
  申: '庚',
  酉: '辛',
  戌: '戊',
  亥: '壬',
};

const GENERATES: Record<string, string> = {
  木: '火',
  火: '土',
  土: '金',
  金: '水',
  水: '木',
};

const CONTROLS: Record<string, string> = {
  木: '土',
  土: '水',
  水: '火',
  火: '金',
  金: '木',
};

function wuxingColor(char?: string): string {
  if (!char) return CHART.body;
  const wuxing = STEM_WUXING[char] ?? BRANCH_WUXING[char];
  return wuxing ? WUXING_TEXT[wuxing] : CHART.body;
}

function FortuneGrid({
  label,
  entries,
  dayStem,
  selected,
  onSelect,
}: {
  label: string;
  entries: readonly (Decade | AnnualFortuneItem)[];
  dayStem?: string;
  selected: (index: number) => boolean;
  onSelect: (index: number) => void;
}) {
  // Balance the two rows on compact screens, preserving chronological order.
  const columns = (max: number) =>
    Math.max(
      1,
      Math.ceil(entries.length / Math.max(1, Math.ceil(entries.length / max))),
    );
  return (
    <section className="bazi-cycle" aria-label={label}>
      <strong>{label}</strong>
      <div
        className="bazi-periods"
        style={
          {
            '--compact-columns': columns(6),
            '--wide-columns': columns(12),
          } as React.CSSProperties
        }
      >
        {entries.map((entry, index) => {
          const year = 'year' in entry ? entry.year : entry.startYear;
          const age = 'year' in entry ? entry.age : entry.startAge;
          const stem = entry.heavenStem ?? entry.sixtyCycle?.[0] ?? '';
          const branch = entry.earthBranch ?? entry.sixtyCycle?.[1] ?? '';
          const branchStar = resolveBranchTenStar(dayStem, branch);
          return (
            <button
              type="button"
              key={index}
              aria-pressed={selected(index)}
              onClick={() => onSelect(index)}
            >
              <b>{year ?? '-'}</b>
              {age !== undefined && <span>{age}岁</span>}
              <div>
                <strong className={wuxingColor(stem)}>{stem}</strong>
                {entry.tenStar && <span>{entry.tenStar}</span>}
              </div>
              <div>
                <strong className={wuxingColor(branch)}>{branch}</strong>
                {branchStar && <span>{branchStar}</span>}
              </div>
              {'year' in entry && entry.sound && (
                <span className="bazi-sound">{entry.sound}</span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

// 大运和流年只给天干十神时，地支十神按地支本气与日干关系补齐。
function resolveTenStar(dayStem?: string, targetStem?: string): string {
  if (!dayStem || !targetStem) return '';
  const dayElement = STEM_WUXING[dayStem];
  const targetElement = STEM_WUXING[targetStem];
  const dayPolarity = STEM_POLARITY[dayStem];
  const targetPolarity = STEM_POLARITY[targetStem];
  if (!dayElement || !targetElement || !dayPolarity || !targetPolarity)
    return '';

  const samePolarity = dayPolarity === targetPolarity;
  if (dayElement === targetElement) return samePolarity ? '比肩' : '劫财';
  if (GENERATES[dayElement] === targetElement)
    return samePolarity ? '食神' : '伤官';
  if (GENERATES[targetElement] === dayElement)
    return samePolarity ? '偏印' : '正印';
  if (CONTROLS[dayElement] === targetElement)
    return samePolarity ? '偏财' : '正财';
  if (CONTROLS[targetElement] === dayElement)
    return samePolarity ? '七杀' : '正官';
  return '';
}

function resolveBranchTenStar(dayStem?: string, branch?: string): string {
  return resolveTenStar(dayStem, branch ? BRANCH_MAIN_STEM[branch] : undefined);
}

function classNames(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(' ');
}

// ============ 数据接口 ============
interface HideHeavenStem {
  name: string;
  type?: string;
  element?: string;
}

interface Pillar {
  sixtyCycle: string;
  heavenStem?: { name: string; element?: string; yinYang?: string };
  earthBranch?: {
    name: string;
    element?: string;
    yinYang?: string;
    hideHeavenStems?: HideHeavenStem[];
  };
  sound?: string;
  tenStar?: string | null;
  terrain?: string;
  wangXiang?: string;
}

interface Decade {
  sixtyCycle: string;
  heavenStem?: string;
  earthBranch?: string;
  startAge: number;
  endAge?: number;
  startYear?: number;
  endYear?: number;
  tenStar?: string;
}

interface AnnualFortuneItem {
  year: number;
  sixtyCycle: string;
  heavenStem?: string;
  earthBranch?: string;
  lunarYear?: string;
  age?: number;
  tenStar?: string;
  terrain?: string;
  sound?: string;
}

interface BaziArtifactData {
  bazi?: {
    birthTime?: string;
    gender?: string;
    baziString?: string;
    pillars?: { year?: Pillar; month?: Pillar; day?: Pillar; hour?: Pillar };
    specialSigns?: {
      fetalOrigin?: string;
      fetalBreath?: string;
      ownSign?: string;
      bodySign?: string;
      duty?: string;
      kongWang?: string[];
      xun?: string;
    };
  };
  fortune?: {
    decades?: Decade[];
    annuals?: AnnualFortuneItem[];
    annualStartYear?: number;
    annualEndYear?: number;
    currentAnnualYear?: number;
  };
  pattern?: { name?: string; description?: string; reliability?: string };
}

function getResolvedDecadeEndYear(
  decades: readonly Decade[],
  index: number,
  fallbackEndYear?: number,
): number | undefined {
  const decade = decades[index];
  if (!decade) return undefined;
  if (decade.endYear !== undefined) return decade.endYear;

  const nextStartYear = decades[index + 1]?.startYear;
  if (nextStartYear !== undefined) return nextStartYear - 1;

  return fallbackEndYear ?? decade.startYear;
}

function findDecadeIndexByYear(
  year: number | undefined,
  decades: readonly Decade[],
  fallbackEndYear?: number,
): number | null {
  if (year === undefined) return null;

  const matchedIndex = decades.findIndex((decade, index) => {
    if (decade.startYear === undefined) return false;
    const endYear = getResolvedDecadeEndYear(decades, index, fallbackEndYear);
    return (
      year >= decade.startYear && (endYear === undefined || year <= endYear)
    );
  });

  return matchedIndex === -1 ? null : matchedIndex;
}

function getAnnualsForDecade(
  annuals: readonly AnnualFortuneItem[],
  decades: readonly Decade[],
  decadeIndex: number | null,
  fallbackEndYear?: number,
): readonly AnnualFortuneItem[] {
  if (decadeIndex === null) return annuals;

  const decade = decades[decadeIndex];
  if (!decade || decade.startYear === undefined) return annuals;

  const startYear = decade.startYear;
  const endYear = getResolvedDecadeEndYear(
    decades,
    decadeIndex,
    fallbackEndYear,
  );
  const matchedAnnuals = annuals.filter(
    (item) =>
      item.year >= startYear && (endYear === undefined || item.year <= endYear),
  );

  return matchedAnnuals.length > 0 ? matchedAnnuals : annuals;
}

// ============ 主组件 ============

export default function BaziChart({ data }: { data: BaziArtifactData }) {
  const bazi = data?.bazi;
  const pillars = bazi?.pillars ?? {};
  const decades = data?.fortune?.decades ?? [];
  const annuals = data?.fortune?.annuals ?? [];
  const annualStartYear = data?.fortune?.annualStartYear ?? annuals[0]?.year;
  const annualEndYear =
    data?.fortune?.annualEndYear ?? annuals[annuals.length - 1]?.year;
  const specialSigns = bazi?.specialSigns;
  const kongWang = specialSigns?.kongWang ?? [];
  const defaultSelectedAnnualYear =
    data?.fortune?.currentAnnualYear ?? annuals[0]?.year;
  const defaultSelectedDecadeIndex =
    findDecadeIndexByYear(defaultSelectedAnnualYear, decades, annualEndYear) ??
    (decades.length > 0 ? 0 : null);
  const fortuneSignature = [
    bazi?.birthTime ?? '',
    decades.length,
    decades[0]?.startYear ?? '',
    decades[decades.length - 1]?.startYear ?? '',
    annuals.length,
    annualStartYear ?? '',
    annualEndYear ?? '',
    defaultSelectedAnnualYear ?? '',
  ].join(':');

  const [selectedDecadeIndex, setSelectedDecadeIndex] = useState<number | null>(
    defaultSelectedDecadeIndex,
  );
  const [selectedAnnualYear, setSelectedAnnualYear] = useState<
    number | undefined
  >(defaultSelectedAnnualYear);

  useEffect(() => {
    setSelectedDecadeIndex(defaultSelectedDecadeIndex);
    setSelectedAnnualYear(defaultSelectedAnnualYear);
  }, [defaultSelectedAnnualYear, defaultSelectedDecadeIndex, fortuneSignature]);

  interface TransposedColumn {
    label: string;
    stem: string;
    branch: string;
    tenStarTop: string;
    branchTenStar: string;
    hiddenStems: { stem: string; star: string }[];
    terrain: string;
    selfSitting: string;
    sound: string;
    isDay?: boolean;
    isHighlight?: boolean;
  }

  const columnsData: TransposedColumn[] = [];
  const visibleAnnuals = getAnnualsForDecade(
    annuals,
    decades,
    selectedDecadeIndex,
    annualEndYear,
  );
  const currentAnnual =
    visibleAnnuals.find((item) => item.year === selectedAnnualYear) ??
    visibleAnnuals.find((item) => item.year === defaultSelectedAnnualYear) ??
    visibleAnnuals[0];
  const activeYear = currentAnnual?.year;
  const matchedDecadeIndex =
    selectedDecadeIndex ??
    findDecadeIndexByYear(activeYear, decades, annualEndYear);
  const currentDecade =
    matchedDecadeIndex !== null ? decades[matchedDecadeIndex] : undefined;
  const dayStem =
    pillars.day?.heavenStem?.name ?? pillars.day?.sixtyCycle?.[0] ?? '';
  const visibleAnnualStartYear = visibleAnnuals[0]?.year ?? annualStartYear;
  const visibleAnnualEndYear =
    visibleAnnuals[visibleAnnuals.length - 1]?.year ?? annualEndYear;

  function handleDecadeSelect(index: number) {
    const decadeAnnuals = getAnnualsForDecade(
      annuals,
      decades,
      index,
      annualEndYear,
    );
    const nextAnnualYear =
      decadeAnnuals.find((item) => item.year === selectedAnnualYear)?.year ??
      decadeAnnuals.find((item) => item.year === defaultSelectedAnnualYear)
        ?.year ??
      decadeAnnuals[0]?.year;

    setSelectedDecadeIndex(index);
    if (nextAnnualYear !== undefined) {
      setSelectedAnnualYear(nextAnnualYear);
    }
  }

  function handleAnnualSelect(year: number) {
    setSelectedAnnualYear(year);

    const nextDecadeIndex = findDecadeIndexByYear(year, decades, annualEndYear);
    if (nextDecadeIndex !== null) {
      setSelectedDecadeIndex(nextDecadeIndex);
    }
  }

  // 1. 流年
  if (currentAnnual) {
    columnsData.push({
      label: '流年',
      stem: currentAnnual.heavenStem ?? currentAnnual.sixtyCycle[0] ?? '',
      branch: currentAnnual.earthBranch ?? currentAnnual.sixtyCycle[1] ?? '',
      tenStarTop: currentAnnual.tenStar ?? '',
      branchTenStar: resolveBranchTenStar(
        dayStem,
        currentAnnual.earthBranch ?? currentAnnual.sixtyCycle[1] ?? '',
      ),
      hiddenStems: [],
      terrain: '',
      selfSitting: '',
      sound: currentAnnual.sound ?? '',
      isDay: false,
      isHighlight: true,
    });
  }

  // 2. 大运
  if (currentDecade) {
    columnsData.push({
      label: '大运',
      stem: currentDecade.heavenStem ?? currentDecade.sixtyCycle?.[0] ?? '',
      branch: currentDecade.earthBranch ?? currentDecade.sixtyCycle?.[1] ?? '',
      tenStarTop: currentDecade.tenStar ?? '',
      branchTenStar: resolveBranchTenStar(
        dayStem,
        currentDecade.earthBranch ?? currentDecade.sixtyCycle?.[1] ?? '',
      ),
      hiddenStems: [],
      terrain: '',
      selfSitting: '',
      sound: '',
      isDay: false,
      isHighlight: true,
    });
  }

  // 3. 四柱
  const PILLAR_KEYS = ['year', 'month', 'day', 'hour'] as const;
  const PILLAR_NAMES = ['年柱', '月柱', '日柱', '时柱'];

  PILLAR_KEYS.forEach((key, idx) => {
    const p = pillars[key as keyof typeof pillars];
    if (!p) {
      columnsData.push({
        label: PILLAR_NAMES[idx],
        stem: '',
        branch: '',
        tenStarTop: '',
        branchTenStar: '',
        hiddenStems: [],
        terrain: '',
        selfSitting: '',
        sound: '',
        isDay: key === 'day',
      });
      return;
    }

    const stem = p.heavenStem?.name ?? p.sixtyCycle?.[0] ?? '';
    const branch = p.earthBranch?.name ?? p.sixtyCycle?.[1] ?? '';
    const hidden = p.earthBranch?.hideHeavenStems ?? [];

    columnsData.push({
      label: PILLAR_NAMES[idx],
      stem,
      branch,
      tenStarTop: p.tenStar ?? '',
      branchTenStar: '',
      hiddenStems: hidden.map((h) => ({ stem: h.name, star: h.type ?? '' })),
      terrain: p.terrain ?? '',
      selfSitting: p.wangXiang ?? '',
      sound: p.sound ?? '',
      isDay: key === 'day',
    });
  });

  return (
    <div className="bazi-board w-full space-y-2 @[480px]/artifact:space-y-3 font-sans [container-type:inline-size]">
      {/* 顶部基础信息区 */}
      {(bazi?.birthTime || bazi?.baziString) && (
        <div className="flex flex-wrap items-center gap-x-2 @[480px]/artifact:gap-x-3 gap-y-1 px-3 py-1.5 rounded-lg bg-surface-soft border border-hairline text-[11px] @[480px]/artifact:text-xs">
          {bazi?.birthTime && (
            <span className={CHART.body}>{bazi.birthTime}</span>
          )}
          {bazi?.gender && <span className={CHART.muted}>{bazi.gender}</span>}
          {bazi?.baziString && (
            <span className="text-ink font-medium tracking-wider ml-auto">
              {bazi.baziString}
            </span>
          )}
        </div>
      )}

      {/* 主排盘区: 去掉 min-w 和 overflow-x-auto，强制自适应手机屏幕 */}
      <div className="bg-surface-card border border-hairline rounded-xl shadow-sm overflow-hidden">
        <table className="w-full table-fixed text-center border-collapse">
          <thead>
            <tr className="bg-surface-soft border-b border-hairline-soft">
              <th className="py-1.5 px-0.5 @[480px]/artifact:px-1 text-muted-soft font-medium text-[10px] @[480px]/artifact:text-[11px] w-8 @[480px]/artifact:w-10 border-r border-hairline-soft">
                日期
              </th>
              {columnsData.map((col, idx) => (
                <th
                  key={idx}
                  className={classNames(
                    'py-1.5 px-0.5 text-muted font-medium text-[10px] @[480px]/artifact:text-[11px] border-r border-hairline-soft last:border-r-0',
                    col.isHighlight && 'bg-chart-highlight',
                  )}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="text-[11px] @[480px]/artifact:text-xs">
            {/* 主星 */}
            <tr className="border-b border-hairline-soft">
              <td className="py-1 text-muted-soft text-[10px] @[480px]/artifact:text-[11px] bg-canvas border-r border-hairline-soft">
                主星
              </td>
              {columnsData.map((col, idx) => (
                <td
                  key={idx}
                  className={classNames(
                    'py-1 px-0.5 border-r border-hairline-soft last:border-r-0',
                    col.isDay ? CHART.body + ' font-semibold' : CHART.muted,
                    col.isHighlight && 'bg-chart-highlight',
                  )}
                >
                  {col.isDay
                    ? bazi?.gender === '女'
                      ? '元女'
                      : '元男'
                    : col.tenStarTop || (
                        <span className="text-transparent">-</span>
                      )}
                </td>
              ))}
            </tr>
            {/* 天干 */}
            <tr className="border-b border-hairline-soft">
              <td className="py-1.5 text-muted-soft text-[10px] @[480px]/artifact:text-[11px] bg-canvas border-r border-hairline-soft">
                天干
              </td>
              {columnsData.map((col, idx) => (
                <td
                  key={idx}
                  className={classNames(
                    `py-1.5 px-0.5 text-lg @[480px]/artifact:text-xl font-bold border-r border-hairline-soft last:border-r-0 ${wuxingColor(col.stem)}`,
                    col.isHighlight && 'bg-chart-highlight',
                  )}
                >
                  {col.stem || <span className="text-transparent">-</span>}
                </td>
              ))}
            </tr>
            {/* 地支 */}
            <tr className="border-b border-hairline-soft">
              <td className="py-1.5 text-muted-soft text-[10px] @[480px]/artifact:text-[11px] bg-canvas border-r border-hairline-soft">
                地支
              </td>
              {columnsData.map((col, idx) => (
                <td
                  key={idx}
                  className={classNames(
                    `py-1.5 px-0.5 text-lg @[480px]/artifact:text-xl font-bold border-r border-hairline-soft last:border-r-0 ${wuxingColor(col.branch)}`,
                    col.isHighlight && 'bg-chart-highlight',
                  )}
                >
                  {col.branch ? (
                    <div className="flex flex-col items-center leading-none">
                      <span>{col.branch}</span>
                      {col.branchTenStar && (
                        <span
                          className={
                            CHART.mutedSoft +
                            ' mt-1 text-[9px] @[480px]/artifact:text-[10px] font-medium'
                          }
                        >
                          {col.branchTenStar}
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="text-transparent">-</span>
                  )}
                </td>
              ))}
            </tr>
            {/* 藏干 */}
            <tr className="border-b border-hairline-soft">
              <td className="py-1 text-muted-soft text-[10px] @[480px]/artifact:text-[11px] bg-canvas border-r border-hairline-soft align-top">
                藏干
              </td>
              {columnsData.map((col, idx) => (
                <td
                  key={idx}
                  className={classNames(
                    'py-1 px-0.5 align-top border-r border-hairline-soft last:border-r-0',
                    col.isHighlight && 'bg-chart-highlight',
                  )}
                >
                  {col.hiddenStems.length > 0 ? (
                    <div className="flex flex-col gap-0.5 items-center">
                      {col.hiddenStems.map((h, hIdx) => (
                        <div
                          key={hIdx}
                          className="flex items-center gap-[2px] text-[9px] @[480px]/artifact:text-[10px] leading-none"
                        >
                          <span
                            className={`${wuxingColor(h.stem)} font-medium`}
                          >
                            {h.stem}
                          </span>
                          <span className={CHART.mutedSoft + ' scale-90'}>
                            {h.star}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <span className="text-transparent">-</span>
                  )}
                </td>
              ))}
            </tr>
            {/* 星运 */}
            <tr className="border-b border-hairline-soft">
              <td className="py-1 text-muted-soft text-[10px] @[480px]/artifact:text-[11px] bg-canvas border-r border-hairline-soft">
                星运
              </td>
              {columnsData.map((col, idx) => (
                <td
                  key={idx}
                  className={classNames(
                    'py-1 px-0.5 text-body border-r border-hairline-soft last:border-r-0',
                    col.isHighlight && 'bg-chart-highlight',
                  )}
                >
                  {col.terrain || <span className="text-transparent">-</span>}
                </td>
              ))}
            </tr>
            {/* 自坐 */}
            <tr className="border-b border-hairline-soft">
              <td className="py-1 text-muted-soft text-[10px] @[480px]/artifact:text-[11px] bg-canvas border-r border-hairline-soft">
                自坐
              </td>
              {columnsData.map((col, idx) => (
                <td
                  key={idx}
                  className={classNames(
                    'py-1 px-0.5 text-body border-r border-hairline-soft last:border-r-0',
                    col.isHighlight && 'bg-chart-highlight',
                  )}
                >
                  {col.selfSitting || (
                    <span className="text-transparent">-</span>
                  )}
                </td>
              ))}
            </tr>
            {/* 纳音 */}
            <tr className="border-b border-hairline-soft">
              <td className="py-1 text-muted-soft text-[10px] @[480px]/artifact:text-[11px] bg-canvas border-r border-hairline-soft">
                纳音
              </td>
              {columnsData.map((col, idx) => (
                <td
                  key={idx}
                  className={classNames(
                    'py-1 px-0.5 text-muted text-[9px] @[480px]/artifact:text-[10px] leading-tight border-r border-hairline-soft last:border-r-0',
                    col.isHighlight && 'bg-chart-highlight',
                  )}
                >
                  {col.sound || <span className="text-transparent">-</span>}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      {/* 补充信息：空亡、命宫等 */}
      {(kongWang.length > 0 ||
        specialSigns?.ownSign ||
        specialSigns?.bodySign) && (
        <div className="px-3 py-1.5 rounded-lg bg-surface-soft border border-hairline-soft flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] @[480px]/artifact:text-xs">
          {specialSigns?.ownSign && (
            <span>
              <span className={CHART.mutedSoft + ' mr-1.5'}>命宫</span>
              <span className={CHART.body + ' font-medium'}>
                {specialSigns.ownSign}
              </span>
            </span>
          )}
          {specialSigns?.bodySign && (
            <span>
              <span className={CHART.mutedSoft + ' mr-1.5'}>身宫</span>
              <span className={CHART.body + ' font-medium'}>
                {specialSigns.bodySign}
              </span>
            </span>
          )}
          {kongWang.length > 0 && (
            <span>
              <span className={CHART.mutedSoft + ' mr-1.5'}>空亡</span>
              <span className={CHART.body + ' font-medium tabular-nums'}>
                {kongWang.join(' · ')}
              </span>
            </span>
          )}
        </div>
      )}

      {/* 大运流年统一时间轴 */}
      {(decades.length > 0 || annuals.length > 0) && (
        <div className="bazi-fortune">
          {visibleAnnualStartYear && visibleAnnualEndYear && (
            <header>
              <strong>大运流年</strong>
              <span>
                流年 {visibleAnnualStartYear}–{visibleAnnualEndYear} ·{' '}
                {visibleAnnuals.length} 条
              </span>
            </header>
          )}
          {decades.length > 0 && (
            <FortuneGrid
              label="大运"
              entries={decades}
              dayStem={dayStem}
              selected={(index) => index === selectedDecadeIndex}
              onSelect={handleDecadeSelect}
            />
          )}
          {annuals.length > 0 && (
            <FortuneGrid
              label="流年"
              entries={visibleAnnuals}
              dayStem={dayStem}
              selected={(index) => visibleAnnuals[index].year === activeYear}
              onSelect={(index) =>
                handleAnnualSelect(visibleAnnuals[index].year)
              }
            />
          )}
        </div>
      )}
    </div>
  );
}

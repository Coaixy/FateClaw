import type { OfficialSkillRef } from './index.js';

export const CHART_TITLES = {
  'iching-paipan': '六爻',
  'qimen-paipan': '奇门遁甲',
  'bazi-paipan': '八字',
  'liuren-paipan': '大六壬',
  'ziwei-paipan': '紫微斗数',
  'meihua-paipan': '梅花易数',
  'jingzhan-paipan': '经占',
} as const;

export function skillCatalogue(
  skills: OfficialSkillRef[],
  suggestions: string[] = [],
) {
  const suggested = new Set(suggestions);
  const groups = new Map<string, string[]>();
  for (const [index, skill] of skills.entries()) {
    // read and grep resolve K numbers against the original capability snapshot.
    const key = 'K' + (index + 1);
    const chart =
      skill.chart && Object.hasOwn(CHART_TITLES, skill.chart)
        ? CHART_TITLES[skill.chart as keyof typeof CHART_TITLES]
        : '不限盘种';
    const entries = groups.get(chart) ?? [];
    const scope = Array.from(skill.scope.trim())
      .slice(0, 350)
      .join('')
      .split(/\r\n?|\n|\u2028|\u2029/u)
      .map((line) => line.replace(/\s+/gu, ' ').trim())
      .filter(Boolean)
      .map((line) => '> ' + line);
    const labels = [
      skill.aliases?.length && '别名 ' + skill.aliases.join('、'),
      skill.isDefault && '本盘种默认',
      suggested.has(skill.id) && '推荐',
    ].filter(Boolean);
    entries.push(
      [
        !entries.length && '## ' + chart + '\n',
        '### ' +
          skill.name.replace(/\s+/gu, ' ').trim() +
          ' · ' +
          key +
          '/SKILL.md',
        labels.join(' · ').replace(/\s+/gu, ' '),
        ...scope,
        ...(skill.references ?? []).map((path) => key + '/' + path),
      ]
        .filter(Boolean)
        .join('\n'),
    );
    groups.set(chart, entries);
  }
  return [...groups.values()].flat();
}

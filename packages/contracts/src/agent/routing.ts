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

/** Expose the owner's metadata, never guessed matches or full skill bodies.
 * The K number must match the indices used by read and grep. */
export function skillCatalogue(
  skills: OfficialSkillRef[],
  suggestions: string[] = [],
) {
  const suggested = new Set(suggestions);
  return skills.map((s, i) =>
    [
      'K' + (i + 1) + '/SKILL.md',
      s.name,
      (s.chart && CHART_TITLES[s.chart as keyof typeof CHART_TITLES]) || '',
      s.scope.replaceAll('\n', ' ').trim().slice(0, 100),
      s.aliases?.length ? '别名 ' + s.aliases.join('、') : '',
      s.isDefault ? '本盘种默认' : '',
      suggested.has(s.id) ? '推荐' : '',
      ...(s.references ?? []).map((path) => 'K' + (i + 1) + '/' + path),
    ]
      .filter(Boolean)
      .join(' · '),
  );
}

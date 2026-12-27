import { describe, it, expect } from 'vitest';
import { skillCatalogue, type OfficialSkillRef } from '../src/agent/index.js';

function method(
  name: string,
  settings: Partial<OfficialSkillRef> = {},
): OfficialSkillRef {
  return {
    id: name,
    revision: 'a',
    generation: 'g',
    name,
    priority: 0,
    checksum: 'sum',
    scope: '紫微',
    chart: 'ziwei-paipan',
    ...settings,
  };
}
const first = method('白派紫微飞星', { isDefault: true, aliases: ['飞星'] });
const second = method('白派飞宫紫微斗数', { aliases: ['飞宫'] });
const skills = [first, second];
describe('published skill catalogue', () => {
  it('includes all titles and owner aliases without classifying the message', () => {
    const [a, b] = skillCatalogue(skills);
    expect(a).toContain('白派紫微飞星');
    expect(a).toContain('本盘种默认');
    expect(a).toContain('别名 飞星');
    expect(b).toContain('别名 飞宫');
    expect(b).not.toContain('默认');
  });
  it('places related methods together without changing which file each K path opens', () => {
    const mixed = [
      first,
      method('鸣法', { chart: 'qimen-paipan', references: ['入门.md'] }),
      second,
      method('通论', { chart: undefined }),
    ];
    const lines = skillCatalogue(mixed, [second.id, 'withdrawn']);
    expect(lines).toHaveLength(mixed.length);
    expect(lines[0]).toContain('## 紫微斗数');
    expect(lines[0]).toContain('白派紫微飞星 · K1/SKILL.md');
    expect(lines[1]).toContain('白派飞宫紫微斗数 · K3/SKILL.md');
    expect(lines[1]).toContain('推荐');
    expect(lines[2]).toContain('鸣法 · K2/SKILL.md');
    expect(lines[2]).toContain('K2/入门.md');
    expect(lines[3]).toContain('通论 · K4/SKILL.md');
    expect(mixed.map((s) => s.name)).toEqual([
      first.name,
      '鸣法',
      second.name,
      '通论',
    ]);
    expect(skillCatalogue([first], [second.id])[0]).not.toContain('推荐');
  });
  it('keeps multiline descriptions quoted and bounded without splitting Unicode characters', () => {
    const lines = skillCatalogue([
      { ...first, scope: '飞星与四化\r\n  \n## 资料中的章节' },
      { ...second, scope: '文'.repeat(349) + '𠮷末' },
    ]);
    expect(lines[0]).toContain('\n> 飞星与四化\n> ## 资料中的章节');
    expect(lines[1]).toContain('文'.repeat(349) + '𠮷');
    expect(lines[1]).not.toContain('末');
    expect(skillCatalogue([])).toEqual([]);
  });
});

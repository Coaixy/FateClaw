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
  it('retains stable K ids and never reorders or hides alternatives based on a previous read', () => {
    const lines = skillCatalogue(skills, [second.id, 'withdrawn']);
    expect(lines[0]).toContain('K1/SKILL.md');
    expect(lines[1]).toContain('K2/SKILL.md');
    expect(lines[1]).toContain('推荐');
    expect(lines).toHaveLength(2);
    expect(skillCatalogue([first], [second.id])[0]).not.toContain('推荐');
  });
  it('keeps scope bounded and maps reference paths to the right entry', () => {
    const lines = skillCatalogue([
      first,
      { ...second, scope: 'x'.repeat(300), references: ['章节.md'] },
    ]);
    expect(lines[1]).toContain('K2/章节.md');
    expect(lines[1]).not.toContain('x'.repeat(101));
    expect(skillCatalogue([])).toEqual([]);
  });
});

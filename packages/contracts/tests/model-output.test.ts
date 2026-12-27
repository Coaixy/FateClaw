import { describe, it, expect } from 'vitest';
import { hasToolMarkup, publicTextStream } from '../src/chat/index.js';

const leaked =
  '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="create_paipan">\n<｜｜DSML｜｜ parameter name="userConfirmed" string="false">true</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>';
describe('tool protocol is never a user-visible reply or a casting command', () => {
  it.each([
    leaked,
    leaked.replaceAll('｜', '|'),
    '<｜DSML｜function_calls>',
    '<|tool▁calls▁begin|>',
    '<tool_call>{"name":"create_paipan"}</tool_call>',
    '<function_calls>',
    '<invoke name="create_paipan">',
    '&lt;||DSML|| calls&gt;',
    '</｜｜DSML｜｜ invoke>',
  ])('guards every split of %s', (text) => {
    expect(hasToolMarkup(text)).toBe(true);
    for (let i = 0; i <= text.length; i++) {
      const stream = publicTextStream();
      const result =
        stream.push('正文' + text.slice(0, i)) +
        stream.push(text.slice(i)) +
        stream.push('ignored') +
        stream.finish();
      expect(result).toBe('正文');
      expect(stream.invalid).toBe(true);
    }
    const stream = publicTextStream();
    expect(
      Array.from(text, (c) => stream.push(c)).join('') + stream.finish(),
    ).toBe('');
    expect(stream.invalid).toBe(true);
  });
  it.each([
    '甲 < 乙，x < 3 & y > 2',
    '<div>示例</div>',
    'DSML 是什么？',
    '请看 A ｜ B 和 <strong>小标题</strong>',
    '```visualization\nabc\n```',
    'a <',
    '| 表格 | A |',
    'T &amp; C < 10',
  ])('does not disrupt prose: %s', (text) => {
    const stream = publicTextStream();
    expect(
      Array.from(text, (c) => stream.push(c)).join('') + stream.finish(),
    ).toBe(text);
    expect(stream.invalid).toBe(false);
    expect(hasToolMarkup(text)).toBe(false);
  });
});

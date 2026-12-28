import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';
import {
  ActionRow,
  Button,
  ChoiceGroup,
  IconButton,
  OptionPicker,
} from '@fateclaw/chat-ui/ui';
import { I18nProvider } from '@fateclaw/chat-ui/lib/i18n';
import { ChartCatalog } from '@/components/ai-chat/chart-catalog';
import {
  INITIAL_PAIPAN_SHEET_STATE as empty,
  paipanSheetReducer as reduce,
} from '@/components/ai-chat/paipan-sheet-state';
import {
  revisionDraft,
  PAIPAN_SHEET_HELPERS as fields,
} from '@/components/ai-chat/paipan-sheet-helpers';

const six = { skill: 'iching-paipan', name: '六爻排盘', description: '' };
const qi = { skill: 'qimen-paipan', name: '奇门遁甲排盘', description: '' };
const pick = (item?: typeof six) => ({ type: 'pick' as const, item });
const preview = {
  previewId: 'test',
  expiresAt: '2026-12-25T00:00:00.000Z',
  skillContextEntry: { skill: six.skill, output: 'test' },
};

describe('chart dialog', () => {
  it('keeps the chart picker focused on enabled methods, pasting and saved charts', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <ChartCatalog
          catalog={[qi, six]}
          onChoose={vi.fn()}
          onPaste={vi.fn()}
          onBoards={vi.fn()}
        />
      </I18nProvider>,
    );
    expect(html.indexOf('六爻')).toBeLessThan(html.indexOf('奇门遁甲'));
    expect(html).toContain('粘贴盘面');
    expect(html).toContain('我的盘库');
    expect(html).not.toMatch(
      /<input|<textarea|<select|<details|八字|付费模型|记忆/,
    );
  });
  it('revises a frozen chart without throwing the coins or drawing a random hour again', () => {
    const draft = revisionDraft({
      skill: six.skill,
      output: '',
      chartInput: { method: 'dayan', datetime: '2026-02-04 08:00' },
      artifactData: { yaoString: '688878' },
    });
    expect(fields.buildSubmitInputForSkill(six.skill, draft)).toEqual({
      datetime: '2026-02-04 08:00',
      method: 'manual',
      yao: '688878',
    });
    const next = revisionDraft({
      skill: 'liuren-paipan',
      output: '',
      chartInput: { timeMode: 'random', solarDate: '2026-02-04' },
      artifactData: { input: { hour: 21 } },
    });
    expect(
      fields.buildSubmitInputForSkill('liuren-paipan', next),
    ).toMatchObject({ timeMode: 'custom', hour: 21, solarDate: '2026-02-04' });
  });
  it('opens the coin tray for Liuyao without changing the Jingzhan default', () => {
    const first = reduce(empty, pick(six));
    expect(first.draft.method).toBe('coins');
    expect(
      reduce(empty, pick({ ...six, skill: 'jingzhan-paipan' })).draft.method,
    ).toBe('dayan');
    expect(fields.validateDraftForSkill(six.skill, first.draft)).toBeTruthy();
  });
  it('separates method drafts, preserves values on back and resets on dismissal', () => {
    const three = reduce(reduce(empty, pick(six)), {
      type: 'changeDraft',
      changes: [{ path: ['method'], value: 'three' }],
    });
    const numbers = reduce(three, {
      type: 'changeDraft',
      changes: [{ path: ['numbers'], value: [38, 72, 19] }],
    });
    const other = reduce(reduce(numbers, pick()), pick(qi));
    expect(other.draft.numbers).toBeUndefined();
    const custom = reduce(other, {
      type: 'changeDraft',
      changes: [{ path: ['panType'], value: '鸣法' }],
    });
    const restored = reduce(reduce(custom, pick()), pick(six));
    expect(restored.draft).toEqual(numbers.draft);
    expect(reduce(restored, pick(qi)).draft.panType).toBe('鸣法');
    expect(reduce(restored, { type: 'reset' })).toEqual(empty);
  });
  it('clears obsolete previews on editing and changing parameters', () => {
    const ready = reduce(reduce(empty, pick(six)), {
      type: 'previewSuccess',
      result: preview,
    });
    expect(reduce(ready, { type: 'editInput' }).previewResult).toBeNull();
    expect(
      reduce(ready, {
        type: 'changeDraft',
        changes: [{ path: ['numbers'], value: [3, 4, 5] }],
      }).previewResult,
    ).toBeNull();
    expect(reduce(ready, pick()).previewResult).toBeNull();
  });
});
describe('LetFate controls', () => {
  it('exposes a label for icon actions and disables pending actions', () => {
    const html = renderToStaticMarkup(
      <>
        <IconButton label="关闭" />
        <ActionRow>打开</ActionRow>
        <Button loading>发送</Button>
      </>,
    );
    expect(html).toContain('aria-label="关闭"');
    expect(html).toMatch(/<button[^>]+disabled=""[^>]+aria-busy="true"/);
    expect(html.match(/type="button"/g)).toHaveLength(2);
  });
  it('uses independently named radio groups and inline option lists', () => {
    const props = {
      value: 'a',
      title: '盘式',
      options: [
        { value: 'a', label: '转盘' },
        { value: 'b', label: '鸣法' },
      ],
      onChange: vi.fn(),
    };
    const html = renderToStaticMarkup(
      <>
        <ChoiceGroup {...props} />
        <ChoiceGroup {...props} />
        <OptionPicker {...props} />
      </>,
    );
    expect(html.match(/type="radio"/g)).toHaveLength(4);
    expect(new Set(html.match(/name="[^"]+"/g)).size).toBe(2);
    expect(html.match(/checked=""/g)).toHaveLength(2);
    expect(html).toContain('<summary');
    expect(html).not.toContain('<select');
  });
});

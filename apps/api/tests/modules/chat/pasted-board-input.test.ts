import { describe, expect, it } from 'vitest';

import { normalizeChatSessionMessageBody } from '#modules/chat/pasted-board-input';

describe('normalizeChatSessionMessageBody', () => {
  it('checks both comparison identifiers and refuses mixed read/create requests', () => {
    const pair = {
      content: '对照',
      selected_board_message_id: 'first',
      comparison_board_message_id: 'second',
    };
    expect(normalizeChatSessionMessageBody(pair)).toMatchObject({
      ok: true,
      data: { comparisonBoardMessageId: 'second' },
    });
    for (const input of [
      { ...pair, selected_board_message_id: 'second' },
      { ...pair, new_chart_pair: ['bazi-paipan', 'ziwei-paipan'] },
      { content: '双盘', new_chart_pair: ['bazi-paipan', 'missing'] },
    ])
      expect(normalizeChatSessionMessageBody(input).ok).toBe(false);
  });
  it('validates a cents-precision per-turn ceiling for metered messages', () => {
    for (const value of [0, -1, '1.2', NaN, null, 1.005, Infinity])
      expect(
        normalizeChatSessionMessageBody({
          content: '你好',
          max_charge_coins: value,
        }).ok,
      ).toBe(false);
    expect(
      normalizeChatSessionMessageBody({
        content: '你好',
        max_charge_coins: 0.29,
      }),
    ).toMatchObject({ ok: true, data: { maxChargeCoins: 0.29 } });
  });
  it('rejects conflicting action grants without interpreting free text', () => {
    for (const a of [
      { chart_mode: 'new', selected_board_message_id: 'x' },
      { chart_mode: 'bad' },
      { memory_action: 'update', skip_memory: true },
      { memory_action: 'any' },
    ]) {
      expect(
        normalizeChatSessionMessageBody({ content: '请处理', ...a }).ok,
      ).toBe(false);
    }
    expect(
      normalizeChatSessionMessageBody({
        content: '告诉我如何保存',
        chart_mode: 'read',
      }),
    ).toMatchObject({ ok: true, data: { chartMode: 'read' } });
  });
  it('marks answers without changing the user message', () => {
    expect(
      normalizeChatSessionMessageBody({
        content: '我在北京工作。',
        interactive_answer: true,
      }),
    ).toMatchObject({
      ok: true,
      data: {
        inputKind: 'normal',
        content: '我在北京工作。',
        interactiveAnswer: true,
      },
    });
  });
  it('normalizes a regular chat message', () => {
    const result = normalizeChatSessionMessageBody({
      content: '帮我按 1990 年生日排八字',
      selected_board_message_id: '   ',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toEqual({
      content: '帮我按 1990 年生日排八字',
      selectedBoardMessageId: undefined,
      inputKind: 'normal',
      pastedBoard: undefined,
    });
  });

  it('normalizes an explicit user pasted board message', () => {
    const result = normalizeChatSessionMessageBody({
      input_kind: 'user_pasted_board',
      selected_board_message_id: ' board-msg-1 ',
      pasted_board: {
        category: ' 八字 ',
        content: ' 乾造：甲子 乙丑 丙寅 丁卯 ',
        question: ' 看看事业 ',
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.content).toBe('看看事业');
    expect(result.data.selectedBoardMessageId).toBe('board-msg-1');
    expect(result.data.inputKind).toBe('user_pasted_board');
    expect(result.data.pastedBoard).toEqual({
      category: '八字',
      content: '乾造：甲子 乙丑 丙寅 丁卯',
      question: '看看事业',
    });
  });

  it('rejects pasted-board input without board content', () => {
    const result = normalizeChatSessionMessageBody({
      content: '看看事业',
      input_kind: 'user_pasted_board',
      pasted_board: {
        category: '八字',
        content: '   ',
        question: '看看事业',
      },
    });

    expect(result).toEqual({
      ok: false,
      statusCode: 400,
      error: '自贴盘面原文不能为空',
    });
  });

  it('rejects unknown input kinds', () => {
    const result = normalizeChatSessionMessageBody({
      content: 'hello',
      input_kind: 'raw_board',
    });

    expect(result).toEqual({
      ok: false,
      statusCode: 400,
      error: '未知消息输入类型',
    });
  });
});

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MessageDto as Message } from '@fateclaw/contracts/chat';
import { AiChatMessageList } from '@/components/ai-chat/ai-chat-message-list';
import { I18nProvider } from '@/lib/i18n';
import {
  boardData,
  boardTerms,
} from '../../../../../packages/chat-ui/src/components/reading/board-data';
import {
  bindReading,
  resolveTerm,
} from '../../../../../packages/chat-ui/src/components/reading/thread';
import { placeBoardSteps } from '../../../../../packages/chat-ui/src/features/chat/utils/compose-replies';

const compass = {
  盘式: '转盘',
  排局: '阳四局下',
  起局时间: '2026-12-26 23:30',
  值符值使: { 值符星宫: ['禽', '坤'], 值使门宫: ['死', '兑'] },
  门: {
    兑: '死',
    乾: '惊',
    坎: '开',
    艮: '休',
    震: '生',
    巽: '伤',
    离: '杜',
    坤: '景',
  },
  星: {
    坤: '芮禽',
    兑: '柱',
    乾: '心',
    坎: '蓬',
    艮: '任',
    震: '冲',
    巽: '辅',
    离: '英',
  },
  神: {
    坎: '六合',
    坤: '值符',
    震: '玄武',
    巽: '九地',
    乾: '太阴',
    兑: '腾蛇',
    艮: '白虎',
    离: '九天',
  },
};
function lines(code: string, shi = 3, ying = 6) {
  return Array.from(code, (v, i) => ({
    position: i + 1,
    yaoValue: Number(v),
    isMoving: v === '6' || v === '9',
    shiYing: i + 1 === shi ? '世' : i + 1 === ying ? '应' : '',
  })).reverse();
}
function gua(code = '688878') {
  return {
    method: 'manual',
    yaoString: code,
    dongYaoCount: lines(code).filter((l) => l.isMoving).length,
    benGua: { guaName: '比', yaoList: lines(code) },
    zhiGua: {
      guaName: '屯',
      yaoList: lines(
        Array.from(code, (c) => (c === '6' ? '7' : c === '9' ? '8' : c)).join(
          '',
        ),
      ),
    },
  };
}
const cast = (data: unknown) =>
  boardData({ skill: 'iching-paipan', output: '', artifactData: data });
const wheel = (data: unknown) =>
  boardData({ skill: 'qimen-paipan', output: '', artifactData: data });
const session = 'test';
function message(id: string, kind?: string, content = ''): Message {
  return {
    id,
    content,
    metadata: { kind, request_id: 'turn' },
    is_bot_message: !!kind,
    is_from_me: !!kind,
    timestamp: '2026-12-26T18:36:45.000Z',
    account_id: 'web:qa',
    sender: '',
    sender_name: '',
  };
}
const user = message('user', undefined, '我现在能独立带项目了。');
const chart = {
  ...message('q', 'board_result'),
  tool_context: JSON.stringify([
    { skill: 'qimen-paipan', artifactData: compass, output: '排盘' },
  ]),
};
function response(text: string, stream = false, id = 'q'): Message {
  const m = message(
    stream ? 'growing' : 'final',
    stream ? 'streaming' : 'final',
    text,
  );
  m.metadata!.reading = {
    format: 'ink-v1',
    boardMessageId: id,
    userMessageId: 'user',
  };
  return m;
}
describe('mapping real board facts to the reading', () => {
  it('honours the two office positions and the centre in a rotating chart', () => {
    expect(wheel(compass)).toMatchObject({
      envoy: { index: 5, name: '死门' },
      chief: { index: 2, name: '天禽' },
      clock: '2026-12-26 23:30',
    });
    const center = wheel({
      ...compass,
      值符值使: { 值符星宫: ['禽', '中'], 值使门宫: ['死', '中'] },
    });
    expect(center).toMatchObject({ chief: { index: 4 }, envoy: { index: 4 } });
    expect(boardTerms(center!).get('中宫')).toBe(4);
    expect(boardTerms(center!).get('天禽')).toBeUndefined();
    expect(wheel({ ...compass, 门: {} })).toBeUndefined();
  });
  it('keeps the ninth flying door and does not conflate the moving central door with its palace', () => {
    const b = wheel({
      ...compass,
      盘式: '鸣法',
      星: { ...compass.星, 坤: '芮', 中: '禽' },
      门: { ...compass.门, 中: '死', 兑: '中' },
      值符值使: { 值符星宫: ['禽', '中'], 值使门宫: ['中', '兑'] },
    });
    expect(b?.kind === 'compass' && b.cells[4].short).toBe('死');
    expect(boardTerms(b!).get('中门')).toBe(5);
    expect(boardTerms(b!).get('中宫')).toBe(4);
  });
  it('uses ordered line positions for moving, still and multiple changes', () => {
    const first = cast(gua());
    expect(first).toMatchObject({
      code: '688878',
      name: '水地比',
      next: '788878',
      changed: '水雷屯',
      moving: ['初爻'],
    });
    expect(boardTerms(first!).get('世爻')).toBe(2);
    expect(boardTerms(first!).get('应爻')).toBe(5);
    expect(cast(gua('888878'))).toMatchObject({
      moving: [],
      changed: undefined,
    });
    expect(cast(gua('699696'))).toMatchObject({ next: '788787' });
    expect(boardTerms(cast(gua('699696'))!).has('动爻')).toBe(false);
    expect(cast({ ...gua(), dongYaoCount: 4 })).toBeUndefined();
    expect(
      cast({ ...gua(), zhiGua: { guaName: '屯', yaoList: [null] } }),
    ).toBeUndefined();
    expect(
      cast({ ...gua(), benGua: { guaName: '比', yaoList: lines('777777') } }),
    ).toBeUndefined();
  });
  it('never guesses a chart or a quote from unrelated history', () => {
    const s = {
      format: 'ink-v1' as const,
      userMessageId: 'user',
      boardMessageId: 'another',
    };
    const data = wheel(compass)!;
    const reading = bindReading(
      s,
      'turn',
      false,
      { id: 'q', data, terms: boardTerms(data) },
      user,
    )!;
    expect(resolveTerm(reading, '兑七宫', false)).toBeUndefined();
    expect(resolveTerm(reading, '现在', true)).toMatchObject({ at: '现在' });
    expect(resolveTerm(reading, '目前', true)).toBeUndefined();
    expect(
      resolveTerm(
        { ...reading, user: { ...user, content: '现在和现在' } },
        '现在',
        true,
      ),
    ).toBeUndefined();
    expect(
      bindReading(s, 'prior', false, undefined, user)?.user,
    ).toBeUndefined();
  });
  it('keeps the process before a board during reconciliation without crossing other turns', () => {
    const trace = message('t', 'tool_trace');
    const answer = message('a', 'final');
    expect(placeBoardSteps([user, chart, trace, answer])).toEqual([
      user,
      trace,
      chart,
      answer,
    ]);
    expect(placeBoardSteps([user, chart, answer, trace])).toEqual([
      user,
      chart,
      answer,
      trace,
    ]);
    const other = {
      ...trace,
      metadata: { kind: 'tool_trace', request_id: 'other' },
    };
    expect(placeBoardSteps([chart, other])).toEqual([chart, other]);
  });
});

const frames = new Map<number, FrameRequestCallback>();
let counter = 0;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    frames.set(++counter, fn);
    return counter;
  });
  vi.stubGlobal('cancelAnimationFrame', (i: number) => {
    frames.delete(i);
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  frames.clear();
});
async function frame() {
  const batch = Array.from(frames.values());
  frames.clear();
  await act(async () => {
    for (const cb of batch) cb(1);
  });
}
const openSource = vi.fn();
const linkedReplyShown = vi.fn();
const selectSource = vi.fn(),
  restore = vi.fn();
async function render(
  run: (
    host: HTMLElement,
    show: (
      messages: Message[],
      live?: boolean,
      linkedReplyId?: string,
    ) => Promise<void>,
  ) => Promise<void>,
) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  async function show(
    messages: Message[],
    live = false,
    linkedReplyId?: string,
  ) {
    await act(async () => {
      root.render(
        <I18nProvider locale="zh-CN">
          <AiChatMessageList
            modern
            linkedReplyId={linkedReplyId}
            onLinkedReplyShown={linkedReplyShown}
            onSelectBoard={selectSource}
            onRestoreQuestion={restore}
            onOpenBoard={openSource}
            messages={messages}
            liveRequestId={live ? 'turn' : undefined}
            loading={false}
            sending={messages.at(-1)?.metadata?.kind === 'streaming'}
            progressLabel={null}
            selectedSession={session}
            switchingSession={false}
            showCenteredComposer={false}
            composer={null}
          />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    await frame();
    await frame();
  }
  try {
    await run(host, show);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
}

it('opens a linked reply inline with its collapsed tool header and keeps the reader in place', async () => {
  await render(async (host, show) => {
    host.setAttribute('data-artifact-viewport', '');
    const scroll = vi.fn();
    host.scrollTo = scroll;
    const jump = vi.fn();
    host.addEventListener('reading-jump', jump);
    const answer = message('linked', 'final', '查看这条回复');
    answer.metadata!.steps = [
      { tool_call_id: 'read-1', tool_name: 'read', tool_status: 'completed' },
    ];
    const messages = [
      user,
      answer,
      message('next', undefined, '再问一句'),
      message('other', 'final', '其他回复'),
    ];
    await show(messages);
    const header = host.querySelector<HTMLElement>('.lf-process')!;
    header.getBoundingClientRect = () => ({ top: 220 }) as DOMRect;
    await show(messages, false, 'linked');
    expect(scroll).toHaveBeenCalledWith({ top: 208, behavior: 'instant' });
    expect(jump).toHaveBeenCalledOnce();
    expect(linkedReplyShown).toHaveBeenCalledOnce();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    const updated = [...messages, message('later', undefined, '新的消息')];
    await show(updated);
    expect(scroll).toHaveBeenCalledOnce();
    await show(updated, false, 'linked');
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(linkedReplyShown).toHaveBeenCalledTimes(2);
  });
});

it('stages a separate metered interpretation draft for the exact failed request', async () => {
  await render(async (host, show) => {
    const error = message('error', 'error', '解读中断');
    error.metadata!.billing_status = 'waived';
    error.metadata!.retry_board_message_id = 'q';
    await show([user, chart, error]);
    const button = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('沿用此盘重新解读'),
    )!;
    expect(host.textContent).not.toContain('确认发送后');
    button.click();
    expect(selectSource).toHaveBeenLastCalledWith(
      'q',
      expect.stringContaining('阳四局下'),
    );
    expect(restore).toHaveBeenLastCalledWith(
      expect.stringContaining(user.content),
    );
  });
});
it('opens the cited source even if another chart follows or the original page is not loaded', async () => {
  await render(async (host, show) => {
    await show([user, chart, { ...chart, id: 'other' }, response('答复')]);
    const basis = () =>
      Array.from(host.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('本轮依据'),
      )!;
    expect(basis().textContent).toContain('阳四局下');
    expect(basis().querySelector('.lf-basis-time')?.textContent).toBe(
      '2026-12-26 23:30',
    );
    basis().click();
    expect(openSource).toHaveBeenLastCalledWith('q');
    await show([user, chart, response('答复', false, 'previous-page')]);
    expect(basis().textContent).not.toContain('阳四局下');
    basis().click();
    expect(openSource).toHaveBeenLastCalledWith('previous-page');
  });
});

it('keeps compared charts distinct and folds raw usage under the charge', async () => {
  await render(async (host, show) => {
    const second = {
      ...message('second', 'board_result'),
      tool_context: JSON.stringify([
        { skill: 'jingzhan-paipan', artifactData: gua(), output: '排盘' },
      ]),
    };
    const reply = response('答复');
    reply.metadata = {
      ...reply.metadata,
      outcome: 'success',
      reading: { format: 'ink-v1', boardMessageIds: ['q', 'second'] },
      actual_charge_coins: 0.2,
      duration_ms: 42000,
      usage: { promptTokens: 41259, completionTokens: 4275 },
    };
    await show([user, chart, second, reply]);
    const references = host.querySelectorAll<HTMLButtonElement>('.lf-basis');
    expect(references).toHaveLength(2);
    expect(references[0].textContent).toMatch(/甲盘.*阳四局下/);
    expect(references[1].textContent).toMatch(/乙盘.*经占/);
    expect(references[1].querySelectorAll('.lf-symbol i')).toHaveLength(6);
    references[1].click();
    expect(openSource).toHaveBeenLastCalledWith('second');
    const usage = host.querySelector<HTMLDetailsElement>('.lf-usage')!;
    expect(usage.open).toBe(false);
    const summary = usage.querySelector('summary')!;
    expect(summary.textContent).toMatch(/42s.*0.20/);
    expect(summary.textContent).not.toContain('41259');
    summary.click();
    expect(usage.open).toBe(true);
    expect(usage.textContent).toContain('41259');
    expect(host.textContent).not.toContain('记进展');
  });
});

it('replays only on request and keeps the same board and selected palace across the final swap', async () => {
  await render(async (host, show) => {
    const text = '值符在**坤二宫**。';
    await show([user, chart, response(text, true)], true);
    const section = host.querySelector('.lf-reading-board')!;
    expect(section.hasAttribute('data-reveal')).toBe(true);
    await act(async () =>
      host.querySelector<HTMLButtonElement>('.lf-board-play')!.click(),
    );
    await show([user, chart, response(text)], true);
    expect(host.querySelector('.lf-reading-board')).toBe(section);
    expect(section.hasAttribute('data-reveal')).toBe(false);
    expect(
      section.querySelector('[data-locus="2"]')?.getAttribute('aria-pressed'),
    ).toBe('true');
    await act(async () =>
      section.querySelector<HTMLButtonElement>('[data-locus="6"]')!.click(),
    );
    await act(async () =>
      host.querySelector<HTMLButtonElement>('.lf-reading-term')!.click(),
    );
    await frame();
    expect(
      section.querySelector('[data-locus="2"]')?.getAttribute('aria-pressed'),
    ).toBe('true');
    expect(host.querySelectorAll('.lf-reading-board')).toHaveLength(1);
  });
});
it('links a complete bare answer to its source but never an unfinished or embedded word', async () => {
  await render(async (host, show) => {
    await show([user, chart, response('乾宫', true)], true);
    expect(host.querySelector('.lf-reading-term')).toBeNull();
    await show([user, chart, response('乾宫。')], true);
    expect(host.querySelector('.lf-reading-term')?.textContent).toBe('乾宫');
    expect(
      host.querySelector('[data-locus="8"]')?.getAttribute('aria-pressed'),
    ).toBe('true');
    await show([user, chart, response('这句话包含乾宫两个字。')]);
    expect(host.querySelector('.lf-reading-term')).toBeNull();
    await show([user, chart, response('乾宫', false, 'unavailable')]);
    expect(host.querySelector('.lf-reading-term')).toBeNull();
  });
});

it('loads static history with verifiable marked prose and leaves unrelated markup intact', async () => {
  await render(async (host, show) => {
    const content =
      '*现在*，*并不存在*，**兑七宫**，**兑但不匹配**。\n\n> **这三年，积累的本事跟着你走。**\n\n> 普通引用\n\n[**兑七宫**](https://example.org)';
    await show([user, chart, response(content)]);
    expect(host.querySelectorAll('.lf-reading-term')).toHaveLength(2);
    expect(host.querySelector('a button')).toBeNull();
    expect(host.querySelector('mark')?.textContent).toBe('现在');
    expect(host.querySelectorAll('blockquote')).toHaveLength(2);
    expect(host.querySelectorAll('.lf-lake-quote')).toHaveLength(1);
    expect(host.querySelector('[data-reveal]')).toBeNull();
  });
});

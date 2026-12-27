// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { AiChatMessageList } from '@/components/ai-chat/ai-chat-message-list';
import type { Message } from '@/features/chat/api';
import { I18nProvider } from '@/lib/i18n';

function message(id: string, kind: string, content = id): Message {
  return {
    id,
    account_id: 'account',
    sender: '',
    sender_name: '',
    content,
    timestamp: '2026-12-26T01:00:00.000Z',
    is_from_me: kind !== 'question',
    is_bot_message: kind !== 'question',
    metadata: kind === 'question' ? null : { kind },
  };
}

afterEach(() => vi.unstubAllGlobals());

it('shows live steps without a click and respects the reader’s choice through reconciliation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  const show = (messages: Message[], sending = true) =>
    act(async () => {
      root.render(
        <I18nProvider locale="zh-CN">
          <AiChatMessageList
            modern
            messages={messages}
            loading={false}
            sending={sending}
            progressLabel={null}
            selectedSession="session"
            switchingSession={false}
            showCenteredComposer={false}
            composer={null}
          />
        </I18nProvider>,
      );
    });
  const question = message('question', 'question');
  const trace = message('snapshot', 'thinking', '核对盘面');
  const tool = {
    ...message('tool', 'tool_trace'),
    metadata: {
      kind: 'tool_trace',
      tool_name: 'get_session_board',
      tool_status: 'running' as const,
    },
  };
  try {
    await show([question]);
    expect(container.querySelector('[role=status]')?.textContent).toContain(
      '正在思考',
    );
    expect(container.querySelector('.lf-process')).toBeNull();

    await show([question, trace]);
    const button =
      container.querySelector<HTMLButtonElement>('.lf-process button')!;
    expect(button.textContent).toContain('正在思考');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('核对盘面');

    await show([
      question,
      { ...tool, metadata: { ...tool.metadata, tool_name: 'paipan_catalog' } },
    ]);
    expect(container.textContent).toContain('查看排盘方法');
    expect(container.textContent).not.toContain('起盘');
    await show([question, { ...trace, content: '核对盘面时间' }, tool]);
    expect(container.textContent).toContain('核对盘面时间');
    expect(button.textContent).toContain('正在使用工具');
    expect(button.textContent).toContain('2 项');
    await act(() => button.click());
    await show([question, { ...trace, content: '继续核对' }, tool]);
    expect(container.textContent).not.toContain('继续核对');
    await act(() => button.click());
    await show([question, trace, tool, message('partial', 'streaming')]);
    expect(container.querySelector('.lf-process button')).toBe(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.textContent).toContain('思考与执行过程');
    expect(container.querySelectorAll('.lf-byline')).toHaveLength(1);

    const saved = [
      question,
      { ...trace, id: 'saved' },
      { ...tool, id: 'record' },
      message('answer', 'final'),
    ];
    await show(saved, false);
    expect(container.querySelectorAll('.lf-process')).toHaveLength(1);
    expect(container.querySelector('.lf-process button')).toBe(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('.lf-thinking')).toBeNull();
    await act(() => button.click());
    expect(container.textContent).not.toContain('核对盘面');

    await show([...saved, message('next', 'question')]);
    expect(container.querySelector('.lf-thinking')).not.toBeNull();
    await show([
      ...saved,
      message('next', 'question'),
      message('partial', 'streaming'),
      tool,
    ]);
    expect(container.querySelectorAll('.lf-process')).toHaveLength(2);
    expect(container.querySelector('.lf-process[data-active]')).not.toBeNull();
    expect(
      container
        .querySelector('.lf-process[data-active] button')
        ?.getAttribute('aria-expanded'),
    ).toBe('true');

    await show([...saved, message('next', 'question'), trace]);
    expect(container.textContent).toContain('核对盘面');
    await show([
      ...saved,
      message('next', 'question'),
      trace,
      message('response', 'streaming'),
    ]);
    expect(container.textContent).not.toContain('核对盘面');
    expect(
      container.querySelectorAll('.lf-process button[aria-expanded="false"]'),
    ).toHaveLength(2);
    expect(container.querySelectorAll('.lf-byline')).toHaveLength(2);
  } finally {
    await act(() => root.unmount());
  }
});

it('keeps one byline, one copy action and the chart between two persisted answer fragments', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  const part = (
    id: string,
    kind: string,
    content: string,
    request_id = 'one',
  ) => ({ ...message(id, kind, content), metadata: { kind, request_id } });
  const id = 'visualization-' + 'd'.repeat(64);
  const chart = part(id, 'visualization_result', '图表摘要');
  const intro = part('intro', 'assistant', '开场内容');
  const final = part('answer', 'final', '分析结论');
  const render = (messages: Message[]) =>
    act(async () => {
      root.render(
        <I18nProvider locale="zh-CN">
          <AiChatMessageList
            modern
            messages={messages}
            loading={false}
            sending={false}
            progressLabel={null}
            selectedSession="id"
            switchingSession={false}
            showCenteredComposer={false}
            composer={null}
          />
        </I18nProvider>,
      );
      await import('../../../../../packages/chat-ui/src/components/chat/markdown-content');
    });
  try {
    await render([
      message('u', 'question'),
      chart,
      message('t', 'thinking'),
      intro,
      final,
    ]);
    expect(container.querySelectorAll('.lf-byline')).toHaveLength(1);
    expect(container.querySelectorAll('[aria-label="复制回答"]')).toHaveLength(
      1,
    );
    expect(
      container.querySelectorAll('.lf-message-body [role="status"]'),
    ).toHaveLength(1);
    const body = container.querySelector(
      '[data-lf-role="assistant"] .lf-message-body',
    )!;
    expect(body.firstElementChild?.textContent).toBe('开场内容');
    expect(body.lastElementChild?.textContent).toBe('分析结论');
    expect(final.content).toBe('分析结论');
    await render([
      chart,
      intro,
      { ...final, content: '分析结论\n\n```visualization\n' + id + '\n```' },
    ]);
    expect(
      container.querySelectorAll('.lf-message-body [role="status"]'),
    ).toHaveLength(1);
    expect(
      container
        .querySelector('.lf-message-body')
        ?.lastElementChild?.getAttribute('role'),
    ).toBe('status');
    await render([intro, part('other', 'final', '另一轮', 'two')]);
    expect(container.querySelectorAll('.lf-byline')).toHaveLength(2);
  } finally {
    await act(() => root.unmount());
  }
});

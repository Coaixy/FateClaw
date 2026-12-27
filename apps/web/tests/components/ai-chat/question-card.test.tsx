// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QuestionCard } from '@/components/ai-chat/question-card';
import { I18nProvider } from '@/lib/i18n';
import type { Step } from '@/features/chat/interactive-questions';

const steps: Step[] = [
  { title: '想聊什么？', options: [{ label: '事业' }, { label: '感情' }] },
  {
    title: '你最关心什么？',
    options: [{ label: '选择' }, { label: '时机' }],
    multiple: true,
  },
];
beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true));
afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

async function mount(flow = steps, boundQuestion = false) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const send = vi.fn(async (_value: string) => false);
  const close = vi.fn();
  const direct = vi.fn();
  async function render(draftId = 'session-a', userId = 'u', hasDraft = false) {
    await act(async () =>
      root.render(
        <I18nProvider locale="zh-CN">
          <QuestionCard
            key={userId + draftId}
            userId={userId}
            draftId={draftId}
            steps={flow}
            boundQuestion={boundQuestion}
            onClose={close}
            onDirectReply={direct}
            onAnswer={send}
            disabled={false}
            hasDraft={hasDraft}
            loggedIn
          />
        </I18nProvider>,
      ),
    );
  }
  await render();
  const go = () =>
    container.querySelector<HTMLButtonElement>('.lf-question-next')!;
  const inputs = () => Array.from(container.querySelectorAll('input'));
  const click = async (el: HTMLElement) => {
    await act(async () => el.click());
  };
  async function fill(el: HTMLInputElement, value: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  async function unmount() {
    await act(async () => root.unmount());
    container.remove();
  }
  return {
    container,
    render,
    inputs,
    go,
    send,
    close,
    direct,
    click,
    fill,
    unmount,
  };
}

it('keeps answers separate per account and session and submits only once after confirmation', async () => {
  const { container, render, go, inputs, click, fill, send, unmount } =
    await mount();
  try {
    expect(go().disabled).toBe(true);
    await click(inputs()[0]);
    await click(go());
    await click(inputs()[0]);
    await click(inputs()[1]);
    await fill(inputs()[2], '具体怎么做');
    await click(container.querySelector('footer button')!);
    await click(inputs()[1]);
    await click(go());
    await render('session-b');
    expect(go().disabled).toBe(true);
    await render('session-a', 'second');
    expect(go().disabled).toBe(true);
    await render('session-a', 'u', true);
    expect(go().disabled).toBe(true);
    expect(inputs()[2].value).toBe('具体怎么做');
    await render();
    expect(inputs()[0].checked).toBe(true);
    expect(inputs()[1].checked).toBe(true);
    expect(send).not.toHaveBeenCalled();
    await act(async () => {
      go().click();
      go().click();
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      '想聊什么？ 感情\n你最关心什么？ 选择、时机、具体怎么做',
    );
    expect(inputs()[0].checked).toBe(true);
    send.mockResolvedValueOnce(true);
    await click(go());
    expect(go().disabled).toBe(true);
    expect(sessionStorage.length).toBe(0);
  } finally {
    await unmount();
  }
});

it('does not submit a Chinese IME candidate, overwrite a free response, or require a choice', async () => {
  const { inputs, fill, go, send, close, unmount } = await mount([
    { title: '你的出生时间是几点？', options: [] },
  ]);
  try {
    const input = inputs()[0];
    await fill(input, '中午');
    const key = (key: string, isComposing = false) =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key, isComposing, bubbles: true }),
      );
    await act(async () => {
      key('Enter', true);
    });
    expect(send).not.toHaveBeenCalled();
    expect(go().disabled).toBe(false);
    await act(async () => {
      key('Enter');
    });
    expect(send).toHaveBeenCalledWith('中午');
    await act(async () => {
      key('Escape');
    });
    expect(close).toHaveBeenCalledOnce();
    expect(sessionStorage.length).toBe(0);
  } finally {
    await unmount();
  }
});

it('preserves two given numbers and checks the third before transmitting', async () => {
  const { go, inputs, fill, click, send, unmount, render } = await mount(
    [{ field: 'numbers', title: '请填三个数？', options: [] }],
    true,
  );
  try {
    await fill(inputs()[0], '38');
    await fill(inputs()[1], '72');
    await render('session-b');
    await render();
    expect(inputs().map((el) => el.value)).toEqual(['38', '72', '']);
    await fill(inputs()[2], '0');
    expect(go().disabled).toBe(true);
    await fill(inputs()[2], '１９');
    await click(go());
    expect(send).toHaveBeenCalledWith('38 72 19', [
      { question: 1, options: [], text: '38 72 19' },
    ]);
  } finally {
    await unmount();
  }
});

it('jumps over birth questions and drops the values after switching branches', async () => {
  const flow: Step[] = [
    {
      title: '你已有排好的盘面，还是需要我按生辰起盘？',
      options: [
        { label: '需要你按生辰起盘' },
        { label: '我有现成盘面，稍后发给你' },
        { label: '不用生辰，改起一卦问财' },
      ],
    },
    {
      title: '出生时间和出生地？',
      options: [],
      when: { question: 1, options: [1] },
    },
    {
      title: '你的性别是？',
      when: { question: 1, options: [1] },
      options: [{ label: '男' }, { label: '女' }],
    },
  ];
  const { container, go, inputs, click, send, unmount, fill, render } =
    await mount(flow);
  try {
    await click(inputs()[0]);
    await click(go());
    await fill(inputs()[0], '旧分支信息');
    await click(go());
    await click(inputs()[0]);
    const back = () =>
      container.querySelector<HTMLButtonElement>('footer button')!;
    await click(back());
    await click(back());
    await click(inputs()[2]);
    expect(container.querySelector('.lf-question-position')).toBeNull();
    expect(container.innerHTML).not.toContain('旧分支信息');
    expect(JSON.stringify(sessionStorage)).not.toContain('旧分支信息');
    await render('switch-session');
    await render();
    expect(inputs()[2].checked).toBe(true);
    await click(go());
    expect(send).toHaveBeenCalledWith('不用生辰，改起一卦问财');
    await click(inputs()[1]);
    await click(go());
    expect(send).toHaveBeenLastCalledWith('我有现成盘面，稍后发给你');
    await click(inputs()[0]);
    await click(go());
    expect(inputs()[0].value).toBe('');
  } finally {
    await unmount();
  }
});

it('uses actual branch order for previous, next, restored progress and submit', async () => {
  const { container, go, inputs, click, send, unmount, fill, render } =
    await mount([
      { title: '想看什么？', options: [{ label: '学业' }, { label: '工作' }] },
      { title: '什么专业？', options: [], when: { question: 1, options: [1] } },
      { title: '什么工作？', options: [], when: { question: 1, options: [2] } },
    ]);
  try {
    await click(inputs()[1]);
    await click(go());
    expect(container.querySelector('h3')?.textContent).toBe('什么工作？');
    expect(container.querySelector('.lf-question-position')?.textContent).toBe(
      '2 / 2',
    );
    await fill(inputs()[0], '会计');
    await render('switch-session');
    await render();
    expect(inputs()[0].value).toBe('会计');
    await click(container.querySelector('footer button')!);
    expect(container.querySelector('h3')?.textContent).toBe('想看什么？');
    await click(go());
    await click(go());
    expect(send).toHaveBeenLastCalledWith('想看什么？ 工作\n什么工作？ 会计');
  } finally {
    await unmount();
  }
});

it('sends typed alternatives verbatim, without local casting or cancellation', async () => {
  const { go, inputs, fill, click, send, close, unmount } = await mount(
    [
      { title: '起卦方式？', options: [{ label: '报数' }, { label: '略筮' }] },
      {
        title: '请填三个数？',
        field: 'numbers',
        options: [],
        when: { question: 1, options: [1] },
      },
    ],
    true,
  );
  try {
    for (const text of ['报数 38 72', '不用生成', '先不起盘']) {
      await fill(inputs().at(-1)!, text);
      await click(go());
      expect(send).toHaveBeenLastCalledWith(text, [
        { question: 1, options: [], text },
      ]);
    }
    expect(close).not.toHaveBeenCalled();
  } finally {
    await unmount();
  }
});

it('focuses the direct reply path without closing or submitting the bound card', async () => {
  const { container, click, send, close, direct, unmount } = await mount(
    [
      {
        title: '确认选项？',
        options: [{ label: '继续' }, { label: '不用了' }],
      },
    ],
    true,
  );
  try {
    await click(container.querySelector('footer button')!);
    expect(direct).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    await click(container.querySelector('.lf-question-close')!);
    expect(close).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  } finally {
    await unmount();
  }
});

it('collects a calendar date, civil time and gender with distinct validated controls', async () => {
  const { inputs, fill, click, go, send, unmount } = await mount(
    [
      { title: '出生日期？', field: 'date', options: [] },
      { title: '出生时间？', field: 'time', options: [] },
      { title: '性别？', field: 'gender', options: [] },
    ],
    true,
  );
  try {
    expect(inputs()[0].type).toBe('date');
    await fill(inputs()[0], '2026-02-29');
    expect(go().disabled).toBe(true);
    await fill(inputs()[0], '2024-02-29');
    await click(go());
    expect(inputs()[0].type).toBe('time');
    await fill(inputs()[0], '00:00');
    await click(go());
    await click(inputs()[1]);
    await click(go());
    expect(send).toHaveBeenCalledWith(expect.stringContaining('2024-02-29'), [
      { question: 1, options: [], text: '2024-02-29' },
      { question: 2, options: [], text: '00:00' },
      { question: 3, options: [], text: '女' },
    ]);
  } finally {
    await unmount();
  }
});

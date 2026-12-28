import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PastedBoardSheet } from '@/components/ai-chat/pasted-board-sheet';
import { I18nProvider } from '@fateclaw/chat-ui/lib/i18n';

vi.mock('@fateclaw/chat-ui/ui', async (original) => ({
  ...(await original<typeof import('@fateclaw/chat-ui/ui')>()),
  BottomSheet: ({
    children,
    footer,
  }: {
    children: ReactNode;
    footer: ReactNode;
  }) => (
    <>
      {children}
      {footer}
    </>
  ),
}));
vi.mock('@fateclaw/chat-ui/lib/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const cast = {
  category: '八字排盘',
  content: '年柱 甲子\n月柱 乙丑',
  question: '看事业',
};
let host: HTMLDivElement;
let root: Root;
const submit = vi.fn();
const close = vi.fn();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.resetAllMocks();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function show(retained?: typeof cast, blocked?: string) {
  await act(async () =>
    root.render(
      <I18nProvider locale="zh-CN">
        <PastedBoardSheet
          key={retained ? 'restored' : 'initial'}
          open
          initialContent={retained ? '' : cast.content}
          initialQuestion={retained ? '' : cast.question}
          retained={retained}
          submitBlockedMessage={blocked}
          catalog={[
            { skill: 'bazi-paipan', name: cast.category, description: '' },
          ]}
          onSubmit={submit}
          onClose={close}
        />
      </I18nProvider>,
    ),
  );
}
const button = (name: string) =>
  Array.from(host.querySelectorAll('button')).find(
    (b) => b.textContent === name,
  )!;
const fields = () =>
  Array.from(host.querySelectorAll('textarea'), (el) => el.value);

it('keeps an unsubmitted chart open and editable, including on close and reopen', async () => {
  await show();
  let resolve!: (accepted: boolean) => void;
  submit.mockReturnValueOnce(
    new Promise<boolean>((done) => {
      resolve = done;
    }),
  );
  await act(async () => button('发送解读').click());
  expect(button('发送解读').disabled).toBe(true);
  expect(close).not.toHaveBeenCalled();
  await act(async () => resolve(false));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    '尚未发送',
  );
  expect(fields()).toEqual([cast.content, cast.question]);
  await act(async () => button('取消').click());
  expect(close).toHaveBeenCalledExactlyOnceWith({ ...cast, reason: undefined });
  await show(close.mock.calls[0][0]);
  expect(fields()).toEqual([cast.content, cast.question]);
  expect(submit).toHaveBeenCalledOnce();
  submit.mockResolvedValueOnce(true);
  await act(async () => button('发送解读').click());
  expect(submit).toHaveBeenLastCalledWith(cast, expect.any(Function));
  expect(close).toHaveBeenLastCalledWith();
  expect(close).toHaveBeenCalledTimes(2);
});

it('shows an explicit rejection once and keeps it with the unsent form when reopened', async () => {
  await show();
  const reason = '费用来源已变化，请核对后再发送';
  submit.mockImplementationOnce(async (_input, reject) => {
    reject(reason);
    return false;
  });
  await act(async () => button('发送解读').click());
  expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
  expect(host.textContent).toContain(reason);
  expect(host.textContent).not.toContain('网络');
  await act(async () => button('取消').click());
  expect(close).toHaveBeenCalledExactlyOnceWith({ ...cast, reason });
  await show(close.mock.calls[0][0]);
  expect(host.textContent).toContain(reason);
  expect(host.textContent).not.toContain('网络');
  expect(fields()).toEqual([cast.content, cast.question]);
  expect(submit).toHaveBeenCalledOnce();
});

it('identifies an unsent chart even when model loading also failed', async () => {
  await show(undefined, '暂时无法读取模型状态');
  await act(async () => button('发送解读').click());
  expect(submit).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(
    '尚未发送',
  );
  expect(fields()).toEqual([cast.content, cast.question]);
  expect(close).not.toHaveBeenCalled();
});

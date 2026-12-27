// @vitest-environment jsdom

import { act, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HistoryPage from '@/app/history/page';
import { chatSessionsApi, type ChatSession } from '@/features/chat/api';
import { ChatSessionsProvider } from '@/features/chat/hooks/use-chat-sessions';
import {
  calendarDay,
  matchSessionDateFilter,
} from '@/features/chat/hooks/use-session-day';
import { I18nProvider } from '@/lib/i18n';

const { toast, push } = vi.hoisted(() => ({ toast: vi.fn(), push: vi.fn() }));

vi.mock('@/components/app-shell', () => ({
  AppShell: ({ children }: PropsWithChildren) => (
    <ChatSessionsProvider>{children}</ChatSessionsProvider>
  ),
}));

vi.mock('@/components/ai-chat/session-share-dialog', () => ({
  SessionShareDialog: () => null,
}));

vi.mock('@/features/chat/api', () => ({
  chatSessionsApi: {
    readListSnapshot: vi.fn(),
    searchBoards: vi.fn(),
    matters: vi.fn(),
    list: vi.fn(),
    archived: vi.fn(),
    archive: vi.fn(),
    restore: vi.fn(),
  },
}));

vi.mock('@/features/auth/hooks/use-auth', () => {
  const user = { id: 'synthetic-user' };
  return { useAuth: () => ({ user, loading: false }) };
});

vi.mock('@/lib/use-toast', () => ({
  useToast: () => ({ toast }),
}));

vi.mock('next/navigation', () => {
  const router = { push };
  return { usePathname: () => '/history', useRouter: () => router };
});

const unlinked: ChatSession = {
  id: 'unlinked',
  account_id: 'web:synthetic-user',
  title: '没有关联客户的对话',
  created_at: '2026-10-28T00:00:00Z',
  updated_at: '2026-10-28T00:00:00Z',
  client_id: null,
  deleted_at: null,
};
const archived: ChatSession = {
  ...unlinked,
  deleted_at: '2026-10-29T00:00:00Z',
};
const second: ChatSession = {
  ...unlinked,
  id: 'second',
  title: '另一条对话',
};
const remaining: ChatSession = {
  ...unlinked,
  id: 'remaining',
  title: '保留的对话',
};

let root: Root;
let container: HTMLDivElement;

function button(label: string): HTMLButtonElement {
  const result = Array.from(container.querySelectorAll('button')).find(
    (item) =>
      item.textContent === label || item.getAttribute('aria-label') === label,
  );
  expect(result, `Missing button: ${label}`).toBeDefined();
  return result!;
}

async function click(label: string) {
  await act(async () => button(label).click());
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function mount(key = 'history') {
  await act(async () => {
    root.render(
      <I18nProvider locale="zh-CN">
        <HistoryPage key={key} />
      </I18nProvider>,
    );
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.history.replaceState(null, '', '/history');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.mocked(chatSessionsApi.list).mockResolvedValue([unlinked]);
  vi.mocked(chatSessionsApi.archived).mockResolvedValue([archived]);
  vi.mocked(chatSessionsApi.archive).mockResolvedValue({ success: true });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('conversation calendar dates', () => {
  it('changes a late evening label at local midnight across the year boundary', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
      vi.mocked(chatSessionsApi.list).mockResolvedValue([
        {
          ...unlinked,
          updated_at: new Date(2026, 11, 31, 23, 55).toISOString(),
        },
      ]);
      await mount();
      expect(container.textContent).toContain('今天 ·');
      await act(async () => {
        vi.advanceTimersByTime(1500);
      });
      expect(container.textContent).toContain('昨天 ·');
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the same local day for the date filters across month boundaries', () => {
    const today = calendarDay(new Date(2026, 3, 1, 0, 1));
    const ago = (days: number) =>
      new Date(2026, 3, 1 - days, 23, 59).toISOString();
    expect(matchSessionDateFilter(ago(1), 'today', today)).toBe(false);
    expect(matchSessionDateFilter(ago(6), '7d', today)).toBe(true);
    expect(matchSessionDateFilter(ago(7), '7d', today)).toBe(false);
    expect(matchSessionDateFilter(ago(29), '30d', today)).toBe(true);
    expect(matchSessionDateFilter(ago(30), '30d', today)).toBe(false);
    expect(matchSessionDateFilter(ago(30), 'older', today)).toBe(true);
  });
});

describe('conversation archive management', () => {
  it('lets the user immediately undo a successful archive without opening the archive', async () => {
    vi.mocked(chatSessionsApi.restore).mockResolvedValueOnce(unlinked);
    await mount();
    await click('归档对话');
    const action = toast.mock.calls.at(-1)?.[3];
    expect(action?.label).toBe('撤销');
    await act(async () => action.run());
    expect(chatSessionsApi.restore).toHaveBeenCalledWith(unlinked.id);
    expect(container.textContent).toContain(unlinked.title);
    expect(chatSessionsApi.archived).not.toHaveBeenCalled();
  });
  it('does not reuse an undo action after leaving the history screen', async () => {
    await mount();
    await click('归档对话');
    const action = toast.mock.calls.at(-1)?.[3];
    await act(async () => root.render(null));
    await act(async () => action.run());
    expect(chatSessionsApi.restore).not.toHaveBeenCalled();
  });
  it('hides rows during concurrent requests and restores only the failed row in place', async () => {
    const firstArchive = deferred<{ success: true }>();
    const secondArchive = deferred<{ success: true }>();
    vi.mocked(chatSessionsApi.list).mockResolvedValue([
      unlinked,
      second,
      remaining,
    ]);
    vi.mocked(chatSessionsApi.archive)
      .mockReturnValueOnce(firstArchive.promise)
      .mockReturnValueOnce(secondArchive.promise);

    await mount();
    const firstButton = button('归档对话');
    await act(async () => {
      firstButton.click();
      firstButton.click();
    });
    expect(chatSessionsApi.archive).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain(unlinked.title);
    expect(container.textContent).toContain(second.title);

    await click('归档对话');
    expect(chatSessionsApi.archive).toHaveBeenNthCalledWith(2, second.id);
    expect(container.textContent).not.toContain(second.title);
    expect(container.textContent).toContain(remaining.title);
    expect(toast).not.toHaveBeenCalled();

    await act(async () => secondArchive.resolve({ success: true }));
    await act(async () => firstArchive.reject(new Error('归档暂时失败')));
    expect(container.textContent).toContain(unlinked.title);
    expect(container.textContent).not.toContain(second.title);
    expect(container.textContent!.indexOf(unlinked.title)).toBeLessThan(
      container.textContent!.indexOf(remaining.title),
    );
    expect(toast).toHaveBeenCalledWith('error', '归档暂时失败');
    expect(
      toast.mock.calls.filter(([type]) => type === 'success'),
    ).toHaveLength(1);

    await click('归档对话');
    expect(chatSessionsApi.archive).toHaveBeenNthCalledWith(3, unlinked.id);
    expect(container.textContent).not.toContain(unlinked.title);
  });

  it.each([true, false])(
    'keeps a row hidden across navigation when the stale list arrives before confirmation: %s',
    async (listArrivesFirst) => {
      const archive = deferred<{ success: true }>();
      const staleList = deferred<ChatSession[]>();
      vi.mocked(chatSessionsApi.archive).mockReturnValueOnce(archive.promise);
      await mount();
      await click('归档对话');
      vi.mocked(chatSessionsApi.list).mockReturnValueOnce(staleList.promise);
      await mount('after-navigation');

      async function receiveList() {
        await act(async () => staleList.resolve([unlinked, remaining]));
        expect(container.textContent).toContain(remaining.title);
        expect(container.textContent).not.toContain(unlinked.title);
      }

      if (listArrivesFirst) await receiveList();
      await act(async () => archive.resolve({ success: true }));
      if (!listArrivesFirst) await receiveList();
      expect(container.textContent).not.toContain(unlinked.title);
    },
  );

  it('leaves a newly opened conversation selected when an earlier archive completes', async () => {
    const archive = deferred<{ success: true }>();
    vi.mocked(chatSessionsApi.list).mockResolvedValue([unlinked, second]);
    vi.mocked(chatSessionsApi.archive).mockReturnValueOnce(archive.promise);
    window.history.replaceState(null, '', `/history?sid=${unlinked.id}`);
    await mount();
    await click('归档对话');

    const secondRow = container.querySelector<HTMLElement>('[role="button"]');
    expect(secondRow?.textContent).toContain(second.title);
    await act(async () => secondRow?.click());
    expect(push).toHaveBeenLastCalledWith(`/ai-chat?sid=${second.id}`);

    await act(async () => archive.resolve({ success: true }));
    expect(push).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'reconciles an open archive list after confirmation when the server lists the row early: %s',
    async (serverListsPendingArchive) => {
      const archive = deferred<{ success: true }>();
      const refreshedList = deferred<ChatSession[]>();
      const previouslyArchived = { ...second, deleted_at: archived.deleted_at };
      vi.mocked(chatSessionsApi.archive).mockReturnValueOnce(archive.promise);
      vi.mocked(chatSessionsApi.archived)
        .mockResolvedValueOnce(
          serverListsPendingArchive
            ? [previouslyArchived, archived]
            : [previouslyArchived],
        )
        .mockReturnValueOnce(refreshedList.promise);
      vi.mocked(chatSessionsApi.restore).mockResolvedValueOnce(second);
      await mount();
      await click('归档对话');
      await click('已归档');
      expect(container.textContent).toContain(second.title);
      expect(container.textContent).not.toContain(unlinked.title);

      await act(async () => archive.resolve({ success: true }));
      expect(chatSessionsApi.archived).toHaveBeenCalledTimes(2);
      await click('恢复');
      expect(chatSessionsApi.restore).toHaveBeenCalledWith(second.id);
      await act(async () =>
        refreshedList.resolve([archived, previouslyArchived]),
      );
      expect(container.textContent).toContain(unlinked.title);
      expect(container.textContent).not.toContain(second.title);

      await click('未归档');
      expect(container.textContent).toContain(second.title);
      expect(container.textContent).not.toContain(unlinked.title);
    },
  );

  it('finds an unlinked conversation after archiving and restores it to the active list without reloading', async () => {
    await mount();
    await click('归档对话');
    expect(container.textContent).not.toContain(unlinked.title);

    await click('已归档');
    expect(container.textContent).toContain(unlinked.title);
    expect(container.querySelector('[role="button"]')).toBeNull();

    vi.mocked(chatSessionsApi.restore).mockRejectedValueOnce(
      new Error('恢复暂时失败'),
    );
    await click('恢复');
    expect(container.textContent).toContain(unlinked.title);
    expect(button('恢复').disabled).toBe(false);

    const restore = deferred<ChatSession>();
    vi.mocked(chatSessionsApi.restore).mockReturnValueOnce(restore.promise);
    await click('恢复');
    expect(button('恢复中…').disabled).toBe(true);
    expect(button('未归档').disabled).toBe(true);
    await act(async () =>
      restore.resolve({ ...unlinked, updated_at: '2026-10-29T01:00:00Z' }),
    );
    expect(container.textContent).not.toContain(unlinked.title);

    await click('未归档');
    expect(container.textContent).toContain(unlinked.title);
    expect(vi.mocked(chatSessionsApi.list)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(chatSessionsApi.restore)).toHaveBeenLastCalledWith(
      unlinked.id,
    );
  });

  it('shows a failed archive query and supports retrying it', async () => {
    vi.mocked(chatSessionsApi.archived).mockRejectedValueOnce(
      new Error('归档查询暂时失败'),
    );
    await mount();
    await click('已归档');
    expect(container.textContent).toContain('归档查询暂时失败');
    expect(container.textContent).not.toContain('暂无归档对话');

    await click('重试');
    expect(container.textContent).toContain(unlinked.title);
    expect(vi.mocked(chatSessionsApi.archived)).toHaveBeenCalledTimes(2);
  });
});

it('opens the precise original even when the session is outside the current history page', async () => {
  vi.mocked(chatSessionsApi.searchBoards).mockResolvedValue({
    items: [
      {
        title: '水地比',
        skill: 'iching-paipan',
        session_id: 'past',
        session_title: '面试',
        source_message_id: 'original',
        detail: '初爻动',
      },
    ],
  });
  await mount();
  await click('盘面');
  expect(container.textContent).toContain('水地比 · 初爻动');
  await act(async () =>
    Array.from(container.querySelectorAll('button'))
      .find((n) => n.textContent?.includes('水地比'))!
      .click(),
  );
  expect(push).toHaveBeenCalledWith('/ai-chat?sid=past#board=original');
});

it('keeps later results separate and links to the original reply and chart', async () => {
  vi.mocked(chatSessionsApi.matters).mockResolvedValue([
    {
      title: '复试',
      request_id: 'req',
      session_id: 's',
      reply_id: 'a',
      board_ids: ['b'],
      pinned: true,
      created_at: '2026-03-01T00:00:00Z',
      question: '问题',
      answer: '解读',
      updates: [
        { id: 'one', content: '局势已变', created_at: '2026-03-02T00:00:00Z' },
      ],
    },
  ]);
  await mount();
  await click('事项');
  expect(container.textContent).toContain('局势已变');
  expect(container.querySelector('a[href*="receipt=req"]')).toBeTruthy();
  expect(container.querySelector('a[href*="board=b"]')).toBeTruthy();
});

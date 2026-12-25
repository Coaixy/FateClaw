// @vitest-environment jsdom
import { act, type PropsWithChildren, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n';
import { UserMenuDropdown } from '@/components/user-menu-dropdown';
import { IssuesWorkspace } from '@/components/issues/issues-workspace';
import { issuesApi } from '@/features/issues/api';
import ClientsPage from '@/app/clients/page';
import ClientDetail from '@/app/clients/detail/page';
import { LanguageSwitcher } from '@/components/language-switcher';

const { auth, router } = vi.hoisted(() => ({
  auth: { user: { id: 'tester' } as { id: string } | null, loading: false },
  router: { push: vi.fn(), replace: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/components/app-shell', () => ({
  AppShell: ({ children }: PropsWithChildren) => children,
}));
vi.mock('@/features/auth/hooks/use-auth', () => ({ useAuth: () => auth }));
vi.mock('@/features/issues/api', () => ({
  issuesApi: { list: vi.fn(), create: vi.fn() },
}));

let root: Root;
let container: HTMLDivElement;
const empty = { page: 1, page_size: 20, items: [], total: 0, unread_ids: [] };
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubEnv('NEXT_PUBLIC_CHAT_LAYOUT', '');
  vi.resetAllMocks();
  auth.user = { id: 'tester' };
  vi.mocked(issuesApi.list).mockResolvedValue(empty);
  window.history.replaceState(null, '', '/issues');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
async function mount(node: ReactNode) {
  await act(async () =>
    root.render(<I18nProvider locale="zh-CN">{node}</I18nProvider>),
  );
}
async function click(label: string) {
  const button = Array.from(container.querySelectorAll('button')).find(
    (el) => el.textContent === label,
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
async function fill(
  field: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(field),
      'value',
    )!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('personal navigation', () => {
  it('exposes only personal destinations and logout', async () => {
    await mount(
      <UserMenuDropdown
        user={{ phone: null }}
        balanceLabel="0"
        avatar={null}
        onNavigate={vi.fn()}
        onLogout={vi.fn()}
      />,
    );
    expect(
      Array.from(container.querySelectorAll('a'), (el) => el.pathname),
    ).toEqual(['/memory', '/membership', '/profile', '/issues']);
    expect(container.querySelector('button')?.textContent).toBe('退出登录');
  });
  it.each([ClientsPage, ClientDetail])(
    'retires old client links without carrying the ID into chat',
    async (Page) => {
      window.history.replaceState(null, '', '/clients/detail?id=example');
      await mount(<Page />);
      expect(router.replace).toHaveBeenCalledWith('/');
      expect(container.textContent).toBe('');
    },
  );
  it('uses one language trigger with a floating list and a single current value', async () => {
    await mount(<LanguageSwitcher row />);
    const trigger = container.querySelector('button[aria-expanded="false"]')!;
    expect(trigger.textContent).toContain('简体中文');
    const choices = document.getElementById(
      trigger.getAttribute('aria-controls')!,
    )!;
    expect(choices.hidden).toBe(true);
    expect(choices.getAttribute('popover')).toBe('manual');
    expect(choices.querySelectorAll('[aria-pressed=true]')).toHaveLength(1);
  });
});

describe('personal feedback', () => {
  it('opens directly on the editor and keeps drafts when checking an empty list', async () => {
    await mount(<IssuesWorkspace />);
    expect(issuesApi.list).not.toHaveBeenCalled();
    const draft = container.querySelector('textarea')!;
    await fill(draft, '一条草稿');
    await click('反馈记录');
    expect(location.hash).toBe('#posts');
    expect(container.textContent).toContain('还没有反馈');
    expect(
      container.querySelector(
        'nav, input[type=search], button[aria-label=筛选]',
      ),
    ).toBeNull();
    await click('写反馈');
    expect(container.querySelector('textarea')?.value).toBe('一条草稿');
    expect(issuesApi.create).not.toHaveBeenCalled();
  });
  it('opens public history for a visitor and offers sign-in', async () => {
    auth.user = null;
    await mount(<IssuesWorkspace />);
    expect(issuesApi.list).toHaveBeenCalledTimes(1);
    expect(container.querySelector('form')).toBeNull();
    expect(container.querySelector('a')?.pathname).toBe('/login');
  });
  it('uses the same submission key after an error without losing input', async () => {
    vi.mocked(issuesApi.create)
      .mockRejectedValueOnce(new Error('请重试'))
      .mockResolvedValueOnce({ id: 21 });
    await mount(<IssuesWorkspace />);
    await fill(
      container.querySelector('input[aria-label="标题"]')!,
      ' 一个建议 ',
    );
    await fill(container.querySelector('textarea')!, '  内容  ');
    await act(async () =>
      container
        .querySelector<HTMLInputElement>('input[value="feature"]')!
        .click(),
    );
    await click('发布');
    expect(container.querySelector('[role=alert]')?.textContent).toBe('请重试');
    await click('发布');
    const [first, second] = vi.mocked(issuesApi.create).mock.calls;
    expect(first[0]).toEqual({
      kind: 'feature',
      title: '一个建议',
      body: '内容',
      request_key: expect.any(String),
    });
    expect(second[0]).toEqual(first[0]);
    expect(router.push).toHaveBeenCalledWith('/issues/detail?id=21');
  });
});

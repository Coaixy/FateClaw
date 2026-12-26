// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TabSecurity } from '@/components/settings/tab-security';
import { I18nProvider } from '@/lib/i18n';

const { changePassword, logout, replace, toast } = vi.hoisted(() => ({
  changePassword: vi.fn(),
  logout: vi.fn(),
  replace: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('@/features/auth/api', () => ({ authApi: { changePassword } }));
vi.mock('@/features/auth/hooks/use-auth', () => ({
  useAuth: () => ({ user: { has_password: true }, logout }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
vi.mock('@/lib/use-toast', () => ({ useToast: () => ({ toast }) }));

let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.resetAllMocks();
  history.replaceState(null, '', '/profile');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <I18nProvider locale="zh-CN">
        <TabSecurity />
      </I18nProvider>,
    ),
  );
  await act(async () => {
    host.querySelectorAll('input[type="password"]').forEach((input, index) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, index === 0 ? 'old-example' : 'new-example');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('exits the revoked session and prompts for a new login after a password change', async () => {
  changePassword.mockResolvedValueOnce({ success: true });
  await act(async () => host.querySelector('form')!.requestSubmit());
  expect(changePassword).toHaveBeenCalledExactlyOnceWith(
    'old-example',
    'new-example',
  );
  expect(logout).toHaveBeenCalledOnce();
  expect(toast).toHaveBeenCalledWith(
    'success',
    expect.stringContaining('新密码重新登录'),
  );
  expect(replace).toHaveBeenCalledExactlyOnceWith('/login?next=%2Fprofile');
});

it('keeps the form active if the current password is rejected', async () => {
  changePassword.mockRejectedValueOnce(new Error('当前密码不正确'));
  await act(async () => host.querySelector('form')!.requestSubmit());
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(
    '当前密码不正确',
  );
  expect(logout).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});

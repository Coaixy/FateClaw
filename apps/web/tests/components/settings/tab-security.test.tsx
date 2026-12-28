import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TabSecurity } from '@/components/settings/tab-security';
import { I18nProvider } from '@fateclaw/chat-ui/lib/i18n';

const {
  changePassword,
  resetCurrentUserPassword,
  captcha,
  sendCurrentUserSMSCaptcha,
  refresh,
  setAuthToken,
  logout,
  replace,
  toast,
} = vi.hoisted(() => ({
  changePassword: vi.fn(),
  resetCurrentUserPassword: vi.fn(),
  captcha: vi.fn(),
  sendCurrentUserSMSCaptcha: vi.fn(),
  refresh: vi.fn(),
  setAuthToken: vi.fn(),
  logout: vi.fn(),
  replace: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('@/features/auth/api', () => ({
  authApi: {
    changePassword,
    resetCurrentUserPassword,
    captcha,
    sendCurrentUserSMSCaptcha,
  },
}));
vi.mock('@/features/auth/hooks/use-auth', () => ({
  useAuth: () => ({
    user: {
      has_password: true,
      phone_masked: '139****0000',
      phone_verified: true,
    },
    logout,
    refresh,
  }),
}));
vi.mock('@/lib/auth-scoped-cache', () => ({ setAuthToken }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
vi.mock('@fateclaw/chat-ui/lib/use-toast', () => ({
  useToast: () => ({ toast }),
}));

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

it('shows the verification fields separately and returns to the code on an invalid SMS', async () => {
  captcha.mockResolvedValue({ token: 'mock-challenge', svg: '<svg />' });
  sendCurrentUserSMSCaptcha.mockResolvedValue({ success: true });
  const enter = async (input: HTMLInputElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const submit = () =>
    act(async () => host.querySelector('form')!.requestSubmit());
  await act(async () =>
    host.querySelector<HTMLInputElement>('input[value="recover"]')!.click(),
  );
  expect(host.querySelector('input[type="password"]')).toBeNull();
  expect(host.querySelector('form')?.textContent).not.toMatch(
    /新密码|重置密码/,
  );
  const rows = host.querySelectorAll('.lf-code-row');
  expect(rows).toHaveLength(2);
  expect(rows[0].querySelector('button img')).toBeTruthy();
  await enter(rows[0].querySelector('input')!, 'mock-input');
  await act(async () => rows[1].querySelector('button')!.click());
  expect(sendCurrentUserSMSCaptcha).toHaveBeenCalledExactlyOnceWith(
    'mock-challenge',
    'mock-input',
  );
  expect(
    host.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled,
  ).toBe(true);
  await enter(rows[1].querySelector('input')!, '123456');
  await submit();
  expect(resetCurrentUserPassword).not.toHaveBeenCalled();
  expect(host.querySelector('.lf-code-row')).toBeNull();
  const fields = host.querySelectorAll<HTMLInputElement>(
    'input[autocomplete="new-password"]',
  );
  expect(fields).toHaveLength(2);
  for (const field of fields) await enter(field, 'new-example');
  resetCurrentUserPassword.mockRejectedValueOnce(new Error('短信验证码错误'));
  await submit();
  expect(resetCurrentUserPassword).toHaveBeenCalledExactlyOnceWith(
    'new-example',
    '123456',
  );
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(
    '短信验证码错误',
  );
  expect(
    host.querySelector<HTMLInputElement>('[autocomplete="one-time-code"]')
      ?.value,
  ).toBe('');
  expect(setAuthToken).not.toHaveBeenCalled();
  await enter(
    host.querySelector<HTMLInputElement>('[autocomplete="one-time-code"]')!,
    '654321',
  );
  await submit();
  resetCurrentUserPassword.mockResolvedValueOnce({ token: 'mock-response' });
  await submit();
  expect(resetCurrentUserPassword).toHaveBeenLastCalledWith(
    'new-example',
    '654321',
  );
  expect(setAuthToken).toHaveBeenCalledExactlyOnceWith('mock-response');
  expect(refresh).toHaveBeenCalledOnce();
  expect(
    host.querySelector('input[autocomplete="current-password"]'),
  ).toBeTruthy();
  expect(changePassword).not.toHaveBeenCalled();
});

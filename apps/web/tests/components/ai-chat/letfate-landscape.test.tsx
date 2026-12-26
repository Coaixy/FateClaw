// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { Welcome } from '@/components/ai-chat/letfate-landscape';
import { I18nProvider } from '@/lib/i18n';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 25, 9));
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.removeItem('fateclaw:locale');
  document.documentElement.removeAttribute('lang');
  delete document.documentElement.dataset.locale;
});

async function render(active: boolean) {
  await act(async () =>
    root.render(
      <I18nProvider>
        <Welcome active={active} />
      </I18nProvider>,
    ),
  );
}

it('keeps the restored language through mount without applying Chinese fonts first', async () => {
  document.documentElement.lang = 'en';
  localStorage.setItem('fateclaw:locale', 'en');
  const write = vi.spyOn(Storage.prototype, 'setItem');
  await render(true);
  expect(write).not.toHaveBeenCalledWith('fateclaw:locale', 'zh-CN');
  expect(host.querySelector('h1')?.textContent).toBe('Good morning');
  expect(host.querySelector('.lf-signature')).toBeNull();
});

it('updates the greeting on return and leaves only the text in its accessible name', async () => {
  localStorage.setItem('fateclaw:locale', 'zh-TW');
  await render(true);
  const heading = host.querySelector('h1')!;
  expect(heading.getAttribute('aria-label')).toBe('早上好');
  expect(
    heading.querySelector('.lf-signature')?.getAttribute('aria-hidden'),
  ).toBe('true');
  vi.setSystemTime(new Date(2026, 11, 25, 19));
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(heading.textContent).toBe('晚上好');
  expect(heading.getAttribute('aria-label')).toBe('晚上好');
});

it('cancels a pending exit on return and removes the painting immediately for reduced motion', async () => {
  await render(true);
  await render(false);
  expect(host.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
  await render(true);
  await act(async () => {
    vi.runAllTimers();
  });
  expect(host.firstElementChild?.getAttribute('aria-hidden')).toBe('false');
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  await render(false);
  expect(host.childElementCount).toBe(0);
});

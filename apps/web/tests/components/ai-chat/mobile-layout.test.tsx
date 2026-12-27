// @vitest-environment jsdom

import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { MobileLayout } from '@/components/ui/mobile-layout';
import { BottomSheet } from '@/components/ui/bottom-sheet';
import { shouldDismiss } from '../../../../../packages/chat-ui/src/components/ui/panel-motion';

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));
afterEach(() => vi.unstubAllGlobals());

describe('mobile gestures', () => {
  it('snaps back on short, slow drags or a flick in the other direction', () => {
    expect(shouldDismiss(45, 480, 0.17)).toBe(false);
    expect(shouldDismiss(12, 480, 1.1)).toBe(false);
    expect(shouldDismiss(60, 480, -1)).toBe(false);
  });
  it('supports large drags and fast flicks on short and full-height panels', () => {
    expect(shouldDismiss(92, 300, 0.1)).toBe(true);
    expect(shouldDismiss(170, 880, 0.1)).toBe(true);
    expect(shouldDismiss(45, 480, 1.1)).toBe(true);
  });

  it('closes from the current slide position and holds the last frame until unmount', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const root = createRoot(document.createElement('div'));
    function Example() {
      const [open, setOpen] = useState(true);
      return (
        <BottomSheet open={open} onClose={() => setOpen(false)} title="工具">
          六爻
        </BottomSheet>
      );
    }
    try {
      await act(() => root.render(<Example />));
      const panel = document.querySelector<HTMLElement>('.ui-sheet')!;
      panel.style.transform = 'translateY(90px)';
      const cancelledWhileVisible: boolean[] = [];
      const animation = {
        onfinish: () => {},
        cancel: () => cancelledWhileVisible.push(panel.isConnected),
      };
      const animate = vi.fn(() => animation);
      Object.assign(panel, { animate });
      const close = panel.querySelector('button')!;
      close.click();
      close.click();
      expect(animate).toHaveBeenCalledTimes(1);
      expect(animate).toHaveBeenCalledWith(
        [{ transform: 'translateY(90px)' }, expect.anything()],
        expect.objectContaining({ fill: 'forwards' }),
      );
      await act(() => animation.onfinish());
      expect(cancelledWhileVisible).toEqual([false]);
    } finally {
      await act(() => root.unmount());
    }
  });
});

it('keeps the composer in the panned iOS viewport and releases adjustments on zoom or dismissal', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => {
    fn(0);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const viewport = Object.assign(new EventTarget(), {
    scale: 1,
    offsetTop: 338,
    height: 376,
  });
  vi.stubGlobal('visualViewport', viewport);
  // In iOS Safari, innerHeight already shrinks while the layout remains 714px tall.
  vi.stubGlobal('innerHeight', 376);
  const html = document.documentElement;
  Object.defineProperty(html, 'clientHeight', {
    value: 714,
    configurable: true,
  });
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () =>
      root.render(
        <MobileLayout>
          <div />
        </MobileLayout>,
      ),
    );
    expect(html.style.getPropertyValue('--ui-viewport')).toBe('376px');
    expect(html.style.getPropertyValue('--ui-viewport-top')).toBe('338px');
    viewport.scale = 1.5;
    viewport.dispatchEvent(new Event('resize'));
    expect(html.hasAttribute('data-keyboard')).toBe(false);
    viewport.scale = 1;
    viewport.offsetTop = 300;
    viewport.dispatchEvent(new Event('scroll'));
    expect(html.style.getPropertyValue('--ui-viewport-top')).toBe('300px');
    viewport.height = 714;
    viewport.dispatchEvent(new Event('resize'));
    expect(html.style.getPropertyValue('--ui-viewport')).toBe('');
    expect(html.hasAttribute('data-keyboard')).toBe(false);
  } finally {
    await act(async () => root.unmount());
    Reflect.deleteProperty(html, 'clientHeight');
  }
});

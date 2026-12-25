// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { MobileLayout } from '@/components/ui/mobile-layout';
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

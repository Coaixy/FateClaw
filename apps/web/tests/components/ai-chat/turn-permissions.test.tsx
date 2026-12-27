// @vitest-environment jsdom
import { it, vi, expect } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { TurnPermissions } from '@/components/ai-chat/turn-permissions';
it('removes grants when memory is disabled and offers no contradictory actions in temporary sessions with a selection', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.createElement('div'),
    root = createRoot(el),
    changeMemory = vi.fn(),
    skip = vi.fn();
  const props = {
    changeMemory,
    skip,
    changeMode: vi.fn(),
    temporary: false,
    bound: false,
    off: false,
  };
  try {
    await act(async () =>
      root.render(<TurnPermissions {...props} memory="remember" />),
    );
    expect(el.querySelectorAll('select')).toHaveLength(2);
    await act(async () => el.querySelector('input')!.click());
    expect(skip).toHaveBeenCalledWith(true);
    expect(changeMemory).toHaveBeenCalledWith();
    await act(async () =>
      root.render(<TurnPermissions {...props} temporary bound />),
    );
    expect(el.querySelector('select,input')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

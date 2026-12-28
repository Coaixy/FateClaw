import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PaipanSheet } from '@/components/ai-chat/paipan-sheet';
import { CastTitle } from '@/components/ai-chat/cast-title';
import { paipanApi, type PaipanCatalogItem } from '@/features/paipan/api';
import {
  rememberPreference,
  readPreferences,
} from '@/features/paipan/preferences';
import { ApiError } from '@/lib/http/client';
import { I18nProvider } from '@fateclaw/chat-ui/lib/i18n';

vi.mock('@fateclaw/chat-ui/lib/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));
vi.mock('@fateclaw/chat-ui/components/chat/artifact-renderer', () => ({
  ArtifactRenderer: () => (
    <details data-yao="1">
      <summary>白虎</summary>初六
    </details>
  ),
}));

const six: PaipanCatalogItem = {
  skill: 'iching-paipan',
  name: '六爻',
  description: '',
  parameters: {
    type: 'object',
    properties: {
      method: { description: '', type: 'string', enum: ['three', 'manual'] },
    },
  },
};

function preview(code = '688878') {
  const lines = (text: string) =>
    Array.from(text, (digit, i) => ({
      position: i + 1,
      yaoValue: Number(digit),
      isMoving: digit === '6' || digit === '9',
      shiYing: i === 2 ? '世' : i === 5 ? '应' : '',
    })).reverse();
  const yaoList = lines(code);
  return {
    previewId: 'sample',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    skillContextEntry: {
      skill: six.skill,
      output: '原盘',
      artifactData: {
        yaoString: code,
        dongYaoCount: yaoList.filter((row) => row.isMoving).length,
        benGua: { guaName: '比', yaoList },
        zhiGua: {
          guaName: '屯',
          yaoList: lines(code.replaceAll('6', '7').replaceAll('9', '8')),
        },
      },
    },
  };
}

let host: HTMLDivElement;
let root: Root;
const login = vi.fn();
const fields = () =>
  Array.from(document.querySelectorAll<HTMLInputElement>('.lf-numbers input'));
const button = (label: string) =>
  Array.from(document.querySelectorAll('button')).find(
    (el) => el.textContent === label,
  )!;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
  login.mockClear();
});

async function mount() {
  await act(async () =>
    root.render(
      <I18nProvider locale="zh-CN">
        <PaipanSheet
          open
          mode="pre-chat"
          chooseFirst
          canCommit={false}
          preferenceOwner="guest"
          catalog={[six]}
          catalogLoading={false}
          onAuthRequired={login}
          onCommitted={vi.fn()}
          onClose={vi.fn()}
        />
      </I18nProvider>,
    ),
  );
  expect(fields()).toHaveLength(0);
  await act(async () => button('六爻').click());
  await act(async () => document.querySelector('summary')!.click());
  await act(async () => button('三数起卦').click());
}

async function paste() {
  await act(async () => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { getData: () => '３８、７２、１９' },
    });
    fields()[0].dispatchEvent(event);
  });
}

it('remembers the method picked in the catalogue, links one validation message, and retries the same numbers', async () => {
  rememberPreference('guest', six, 'method', 'manual');
  const request = vi
    .spyOn(paipanApi, 'preview')
    .mockRejectedValueOnce(new ApiError(0, 'offline'))
    .mockResolvedValueOnce(preview());
  await mount();
  expect(fields()).toHaveLength(3);
  expect(readPreferences('guest', six)).toEqual({ method: 'three' });
  const first = fields()[0];
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(first, '0');
    first.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const alerts = document.querySelectorAll('[role=alert]');
  expect(alerts).toHaveLength(1);
  expect(alerts[0].textContent).toBe('请填写正整数');
  expect(first.getAttribute('aria-describedby')).toBe(alerts[0].id);
  expect(button('免费起卦').disabled).toBe(true);
  await paste();
  expect(first.hasAttribute('aria-describedby')).toBe(false);
  await act(async () => button('免费起卦').click());
  expect(document.querySelector('footer [role=alert]')?.textContent).toContain(
    '网络连接失败',
  );
  expect(fields().map((field) => field.value)).toEqual(['38', '72', '19']);
  expect(button('免费起卦').disabled).toBe(false);
  await act(async () => button('免费起卦').click());
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[0][0]).toEqual(request.mock.calls[1][0]);
  expect(request.mock.calls[1][0].input).toMatchObject({
    method: 'three',
    numbers: [38, 72, 19],
  });
  expect(document.querySelector('[role=alert]')).toBeNull();
  expect(document.querySelector('h2')?.textContent).toContain(
    '本卦水地比变卦水雷屯初爻动',
  );
  const action = button('登录后带入对话');
  expect(
    document.getElementById(action.getAttribute('aria-describedby')!)
      ?.textContent,
  ).toContain('AI 解读按用量计费');
  const line = document.querySelector('summary')!;
  line.scrollIntoView = vi.fn();
  await act(async () => button('初爻动').click());
  expect(document.activeElement).toBe(line);
  expect(line.parentElement?.hasAttribute('open')).toBe(true);
  await act(async () => action.click());
  expect(login).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      previewResult: expect.objectContaining({ previewId: 'sample' }),
      openLine: 1,
    }),
  );
});

it('retains an expired preview for reading and editing without sending the user to login', async () => {
  const request = vi.spyOn(paipanApi, 'preview').mockResolvedValue(preview());
  await mount();
  await paste();
  await act(async () => button('免费起卦').click());
  await act(async () => {
    vi.advanceTimersByTime(60_001);
  });
  expect(document.querySelector('.ui-sheet-footer')?.textContent).toContain(
    '预览已过期',
  );
  expect(button('登录后带入对话')).toBeUndefined();
  expect(document.querySelector('details[data-yao]')).not.toBeNull();
  await act(async () => button('修改信息').click());
  expect(fields().map((el) => el.value)).toEqual(['38', '72', '19']);
  expect(login).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledOnce();
});

it.each([
  ['688878', ['010000', '010001'], '000001'],
  ['888878', ['010000'], '000000'],
  ['688898', ['010000', '000001'], '010001'],
  ['777779', ['111111', '011111'], '100000'],
] as const)(
  'shows %s from the upper line to the first, with only moving lines reversed',
  async (code, expected, moving) => {
    await act(async () =>
      root.render(
        <I18nProvider locale="zh-CN">
          <CastTitle preview={preview(code)} onLocate={vi.fn()} />
        </I18nProvider>,
      ),
    );
    const glyphs = Array.from(host.querySelectorAll('.lf-gua-lines'));
    expect(glyphs).toHaveLength(expected.length);
    for (const [index, glyph] of glyphs.entries()) {
      expect(glyph.getAttribute('aria-hidden')).toBe('true');
      const bits = (name: 'yang' | 'moving') =>
        Array.from(glyph.querySelectorAll('i'), (line) =>
          line.dataset[name] === 'true' ? '1' : '0',
        ).join('');
      expect(bits('yang')).toBe(expected[index]);
      expect(bits('moving')).toBe(moving);
    }
  },
);

it('does not offer a wrong jump for a static, multi-line or inconsistent cast', async () => {
  for (const [code, label] of [
    ['888878', '静卦'],
    ['688898', '2 个动爻'],
    ['688878', '六爻'],
  ]) {
    const result = preview(code);
    if (label === '六爻')
      result.skillContextEntry.artifactData.dongYaoCount = 0;
    await act(async () =>
      root.render(
        <I18nProvider locale="zh-CN">
          <CastTitle preview={result} onLocate={vi.fn()} />
        </I18nProvider>,
      ),
    );
    expect(host.textContent).toContain(label);
    expect(host.querySelector('button')).toBeNull();
    if (label === '静卦') expect(host.textContent).not.toContain('变卦');
    if (label === '六爻') {
      expect(host.textContent).toBe(label);
      expect(host.querySelector('.lf-gua-lines')).toBeNull();
    }
  }
});

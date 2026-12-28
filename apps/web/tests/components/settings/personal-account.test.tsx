import { act, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { I18nProvider } from '@fateclaw/chat-ui/lib/i18n';
import { WalletWorkspace } from '@/components/settings/wallet/wallet-workspace';
import { billingApi } from '@/features/billing/api';
import { useTurnDraft } from '@/features/chat/hooks/use-turn-draft';

const { confirm, info } = vi.hoisted(() => ({
  confirm: vi.fn(),
  info: {
    available_coins: 115.55,
    purchased_coins: 100.55,
    bonus_coins: 15,
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@/components/app-shell', () => ({
  AppShell: ({ children }: PropsWithChildren) => children,
}));
vi.mock('@/features/billing/api', () => ({
  billingApi: { createRechargeOrder: vi.fn() },
}));
vi.mock('@/features/billing/hooks/use-wallet-overview', () => ({
  useWalletOverview: () => ({
    owner: 'wallet-test',
    billingInfo: info,
    parts: {
      pricing: {
        value: {
          model: {
            input_token_price_per_million_coins: 4,
            output_token_price_per_million_coins: 8,
          },
        },
      },
      status: {},
      ledger: { value: [] },
      orders: {},
      stats: {},
    },
    transactions: [],
    rechargeOrders: [],
    rechargeStats: {
      total_recharge_coins: 100,
      limits: { min_coins: 1.25, max_coins: 35 },
    },
    refresh: vi.fn(),
  }),
}));
vi.mock('@fateclaw/chat-ui/lib/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));
vi.mock('@/lib/use-confirm', () => ({ useConfirm: () => ({ confirm }) }));
let root: Root;
let host: HTMLDivElement;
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
async function show(hash = '') {
  history.replaceState(null, '', '/wallet/' + hash);
  await act(async () =>
    root.render(
      <I18nProvider locale="zh-CN">
        <WalletWorkspace />
      </I18nProvider>,
    ),
  );
}
const active = () =>
  host.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!;
const tabs = () =>
  Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
async function click(label: string) {
  const button = Array.from(host.querySelectorAll('button')).find(
    (el) => el.textContent === label || el.getAttribute('aria-label') === label,
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
describe('personal account', () => {
  it('checks both configured limits and cents before showing payment methods', async () => {
    await show();
    const field = active().querySelector<HTMLInputElement>(
      'input[inputmode="decimal"]',
    )!;
    const next = Array.from(active().querySelectorAll('button')).find(
      (b) => b.textContent === '选择支付方式',
    )!;
    expect(active().querySelector('input[value="50"]')).toBeNull();
    expect(active().textContent).toContain('1.25 到 35.00');
    for (const [value, invalid] of [
      ['0.01', true],
      ['1.24', true],
      ['35.01', true],
      ['2.002', true],
      ['2e1', true],
      ['1.25', false],
      ['35', false],
    ] as const) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(next.disabled, value).toBe(invalid);
    }
    await click('选择支付方式');
    expect(active().textContent).toContain('支付宝');
    expect(billingApi.createRechargeOrder).not.toHaveBeenCalled();
  });
  it('keeps the overview, balance privacy and amount draft in place across tabs', async () => {
    await show('#recharge');
    const overview = host.querySelector('.lf-balance-card')!;
    expect(overview.textContent).toContain('115.55');
    expect(active().textContent).toContain('选择支付方式');
    await click('隐藏余额');
    expect(overview.textContent).not.toMatch(/115\.55|100\.55|15\.00/);
    await act(async () =>
      active().querySelector<HTMLInputElement>('input[value="30"]')!.click(),
    );
    await click('明细');
    expect(location.hash).toBe('#transactions');
    expect(active().textContent).toContain('暂无交易记录');
    expect(overview).toBe(host.querySelector('.lf-balance-card'));
    expect(overview.textContent).toContain('••••');
    await act(async () => {
      tabs()[1].dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
      );
    });
    expect(document.activeElement).toBe(tabs()[0]);
    expect(
      active().querySelector<HTMLInputElement>('input[inputmode="decimal"]')!
        .value,
    ).toBe('30');
    await click('显示余额');
    expect(overview.textContent).toContain('115.55');
    expect(billingApi.createRechargeOrder).not.toHaveBeenCalled();
  });
  it('shows the recharge and transaction tabs', async () => {
    await show();
    expect(tabs().map((tab) => tab.textContent)).toEqual(['充值', '明细']);
    expect(host.textContent).not.toMatch(/会员|续费|到期时间|免费模型/);
    expect(host.textContent).not.toMatch(
      /按实际用量扣积分|输入用量包含|手动排盘免费/,
    );
  });
  it('keeps rates folded and applies a saved or cleared limit to the same account in chat', async () => {
    function ChatLimit({ owner }: { owner: string }) {
      const { maxChargeCoins } = useTurnDraft(owner, 'session');
      return <output>{maxChargeCoins ?? '不限'}</output>;
    }
    async function enter(value: string) {
      const input = host.querySelector<HTMLInputElement>('#reading-limit')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    await show();
    const summary = host.querySelector<HTMLElement>('.lf-overview summary')!;
    expect(summary.closest('details')?.open).toBe(false);
    expect(summary.textContent).toBe('解读费用');
    await act(async () => summary.click());
    expect(summary.closest('details')?.open).toBe(true);
    expect(host.querySelector('details')?.textContent).toMatch(
      /4\.00 积分.*8\.00 积分/,
    );
    await enter('0.001');
    expect(
      host.querySelector<HTMLButtonElement>('#reading-limit + button')
        ?.disabled,
    ).toBe(true);
    await enter('1.25');
    await click('保存');
    expect(summary.textContent).toContain('每次最多 1.25 积分');
    for (const [owner, expected] of [
      ['wallet-test', '1.25'],
      ['other', '不限'],
    ]) {
      await act(async () => root.render(<ChatLimit owner={owner} />));
      expect(host.textContent).toBe(expected);
    }
    await show();
    await act(async () =>
      host.querySelector<HTMLElement>('.lf-overview summary')!.click(),
    );
    await enter('');
    await click('保存');
    await act(async () => root.render(<ChatLimit owner="wallet-test" />));
    expect(host.textContent).toBe('不限');
    expect(billingApi.createRechargeOrder).not.toHaveBeenCalled();
  });
});

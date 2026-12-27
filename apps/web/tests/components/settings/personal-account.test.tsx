// @vitest-environment jsdom
import { act, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n';
import { WalletWorkspace } from '@/components/settings/wallet/wallet-workspace';
import { billingApi } from '@/features/billing/api';

const { confirm, info } = vi.hoisted(() => ({
  confirm: vi.fn(),
  info: {
    membership: { active: false, current_period_end: null as string | null },
    membership_plans: [
      {
        name: '测试会员',
        plan_key: 'membership',
        enabled: true,
        monthly_price_coins: 66,
        display_price_coins: 88,
      },
    ],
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
  billingApi: { subscribeMembership: vi.fn(), createRechargeOrder: vi.fn() },
}));
vi.mock('@/features/billing/hooks/use-membership-overview', () => ({
  useMembershipOverview: () => ({
    billingInfo: info,
    usage: { monthly_messages: 4 },
    refresh: vi.fn(),
  }),
}));
vi.mock('@/features/billing/hooks/use-wallet-overview', () => ({
  useWalletOverview: () => ({
    billingInfo: info,
    parts: {
      pricing: {},
      status: {},
      ledger: { value: [] },
      orders: {},
      stats: {},
    },
    transactions: [],
    rechargeOrders: [],
    rechargeStats: { total_recharge_coins: 100 },
    refresh: vi.fn(),
  }),
}));
vi.mock('@/lib/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/lib/use-confirm', () => ({ useConfirm: () => ({ confirm }) }));
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.resetAllMocks();
  info.membership.active = false;
  info.membership.current_period_end = null;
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
  it.each([false, true])(
    'shows only the wallet even if a legacy account has a plan, active=%s',
    async (activePlan) => {
      info.membership.active = activePlan;
      await show('#subscription');
      expect(tabs().map((tab) => tab.textContent)).toEqual(['充值', '明细']);
      expect(host.textContent).not.toMatch(/会员|续费|到期时间|免费模型/);
      expect(host.textContent).toContain('按实际用量扣积分');
    },
  );
});

import { act, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { I18nProvider } from '@fateclaw/chat-ui/lib/i18n';
import { WalletWorkspace } from '@/components/settings/wallet/wallet-workspace';

const api = vi.hoisted(() => ({
  status: vi.fn(),
  transactions: vi.fn(),
  rechargeOrders: vi.fn(),
  rechargeStats: vi.fn(),
}));
vi.mock('@/features/model-settings/api', () => ({
  modelSettingsApi: {
    overview: async () => ({
      model: {
        input_token_price_per_million_coins: 100,
        output_token_price_per_million_coins: 500,
      },
    }),
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
let owner = 'buyer';
vi.mock('@/features/auth/hooks/use-auth', () => ({
  useAuth: () => ({ user: { id: owner } }),
}));
vi.mock('@/components/app-shell', () => ({
  AppShell: ({ children }: PropsWithChildren) => children,
}));
vi.mock('@/features/billing/api', () => ({ billingApi: api }));
let root: Root;
let host: HTMLDivElement;
const balance = {
  available_coins: 123.45,
  purchased_coins: 123.45,
  bonus_coins: 0,
};
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  owner = 'buyer';
  vi.resetAllMocks();
  api.status.mockResolvedValue(balance);
  api.transactions.mockResolvedValue([]);
  api.rechargeOrders.mockResolvedValue([]);
  api.rechargeStats.mockResolvedValue({
    total_recharge_coins: 200,
    limits: { min_coins: 1, max_coins: 1000 },
  });
  history.replaceState(null, '', '/wallet/#recharge');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
async function show() {
  await act(async () =>
    root.render(
      <I18nProvider locale="zh-CN">
        <WalletWorkspace />
      </I18nProvider>,
    ),
  );
}
describe('independent wallet requests', () => {
  it('keeps balance when stats fail and retries only that section', async () => {
    api.rechargeStats.mockRejectedValueOnce(new Error('503'));
    await show();
    expect(host.textContent).toContain('123.45');
    expect(host.textContent).toContain('500.00 积分');
    expect(host.textContent).toContain('百万 Token');
    expect(host.querySelector('.lf-overview summary')?.textContent).toBe(
      '解读费用',
    );
    expect(host.querySelector('.lf-total')?.textContent).toContain('—');
    expect(host.textContent).not.toContain('选择支付方式');
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[role=alert] button')!.click(),
    );
    expect(host.querySelector('.lf-total')?.textContent).toContain('200');
    expect(api.rechargeStats).toHaveBeenCalledTimes(2);
    expect(api.status).toHaveBeenCalledTimes(1);
    expect(api.transactions).toHaveBeenCalledTimes(1);
  });
  it('keeps the order history accessible when top-ups are closed', async () => {
    api.rechargeStats.mockResolvedValueOnce({
      total_recharge_coins: 200,
      limits: null,
    });
    await show();
    expect(host.textContent).toContain('暂未开放充值');
    expect(host.textContent).not.toContain('选择支付方式');
    expect(host.querySelector('.lf-total')?.textContent).toContain('200');
  });
  it('does not treat missing ledger as empty and leaves top ups accessible', async () => {
    api.status.mockRejectedValueOnce(new Error('503'));
    api.transactions.mockRejectedValueOnce(new Error('503'));
    await show();
    expect(host.textContent).toContain('选择支付方式');
    await act(async () =>
      host.querySelectorAll<HTMLButtonElement>('[role=tab]')[1]!.click(),
    );
    expect(host.textContent).toContain('明细加载失败');
    expect(host.textContent).not.toContain('暂无交易记录');
  });
  it('renders balance before other calls settle, scopes late results to owner', async () => {
    const old = Promise.withResolvers<unknown>();
    api.rechargeStats.mockReturnValueOnce(old.promise);
    await show();
    expect(host.textContent).toContain('123.45');
    owner = 'another';
    api.status.mockRejectedValueOnce(new Error('offline'));
    await show();
    await act(async () => old.resolve({ total_recharge_coins: 11111 }));
    expect(host.textContent).not.toMatch(/123.45|11,?111/);
    expect(host.querySelector('.lf-total')?.textContent).toContain('200');
  });
});

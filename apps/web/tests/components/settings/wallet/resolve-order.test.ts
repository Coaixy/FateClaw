import { expect, it, vi } from 'vitest';
import { resolveReturnedOrder } from '@/components/settings/wallet/recharge-result/resolve-order';
const old = { trade_id: 'first', provider_trade_id: 'one', status: 'paid' };
const current = {
  trade_id: 'second',
  provider_trade_id: 'two',
  status: 'pending',
};
const api = () => ({
  syncRechargeOrder: vi.fn(),
  rechargeOrders: vi.fn().mockResolvedValue([old, current]),
});
it('does not load or sync historical orders without an identifier', async () => {
  const client = api();
  expect(await resolveReturnedOrder('', '', client)).toBeNull();
  expect(client.rechargeOrders).not.toHaveBeenCalled();
  expect(client.syncRechargeOrder).not.toHaveBeenCalled();
});
it('refuses mismatched returned records and recognizes provider only returns', async () => {
  const client = api();
  client.syncRechargeOrder.mockResolvedValue(old);
  expect(await resolveReturnedOrder('second', 'two', client)).toBeNull();
  expect(await resolveReturnedOrder('first', 'two', client)).toBeNull();
  client.syncRechargeOrder.mockResolvedValue(current);
  expect(await resolveReturnedOrder('', 'two', client)).toEqual(current);
  expect(client.syncRechargeOrder).toHaveBeenLastCalledWith('second');
  client.syncRechargeOrder.mockRejectedValue(new Error('offline'));
  expect(await resolveReturnedOrder('two', 'two', client)).toEqual(current);
  expect(await resolveReturnedOrder('', 'no-match', client)).toBeNull();
});

import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n';
import { WalletTransactionsPanel } from '@/components/settings/wallet/wallet-transactions-panel';
import type { WalletTransaction } from '@/features/billing/api';

it('links only the matching active reply and keeps the request ID for archived items', () => {
  const row: WalletTransaction = {
    id: '1',
    user_id: 'buyer',
    kind: 'overage_charge',
    request_id: 'req-1',
    amount_coins: -1,
    reserved_delta_coins: 0,
    balance_source: 'purchased',
    balance_grant_id: null,
    note: '模型 Token 扣费',
    metadata: null,
    created_at: '2026-03-01T00:00:00Z',
  };
  const html = renderToStaticMarkup(
    <I18nProvider>
      <WalletTransactionsPanel
        transactions={[
          { ...row, reply_session_id: 'session', reply_message_id: 'answer' },
          { ...row, id: '2', request_id: 'req-2', reply_archived: true },
        ]}
      />
    </I18nProvider>,
  );
  expect(html).toContain('/ai-chat?sid=session#receipt=req-1&amp;reply=answer');
  expect(html).toContain('title="req-2"');
  expect(html).toContain('解读费用');
  expect(html).not.toMatch(/请求号|模型 Token 扣费/);
  expect(html).toContain('会话已归档');
  expect(html).not.toContain('receipt=req-2');
});

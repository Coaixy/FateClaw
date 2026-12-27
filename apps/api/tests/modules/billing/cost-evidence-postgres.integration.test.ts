import { it, expect } from 'vitest';
import { isolatedDatabase } from '../../isolated-db.js';
import { costReport } from '#modules/billing/provider-costs';
import {
  costExceptions,
  submitCostEvidence,
  withdrawEvidence,
} from '#modules/billing/cost-evidence';

isolatedDatabase('independent supplier reconciliation', (db) => {
  const price = {
    kind: 'rate',
    model: 'node',
    revision: 2,
    from: '2025-01-01T00:00:00Z',
    until: '2025-02-01T00:00:00Z',
    input: 10,
    output: 20,
    reference: 'invoice-1',
  };
  const usage = {
    kind: 'usage',
    model: 'node',
    revision: 2,
    attempt: 'a',
    input: 50000,
    output: 25000,
    reference: 'usage-1',
  };
  const create = async (
    id: string,
    revision: number | null,
    date = '2025-01-01',
    status = 'unknown',
  ) =>
    db().query(
      `INSERT INTO provider_usage
   (id,model_id,purpose,usage_known,input_tokens,output_tokens,model_revision,attempt_status,created_at)
   VALUES($1,'node','chat',false,0,0,$2,$3,$4)`,
      [id, revision, status, date],
    );
  it('previews revision-scoped historical prices and refuses a changed set or amount', async () => {
    await create('a', 2);
    await create('b', 1);
    await create('legacy', null);
    await create('boundary', 2, '2025-02-01');
    await create('live', 2, '2025-01-01', 'dispatching');
    const preview = await submitCostEvidence(price);
    expect(preview?.count).toBe(1);
    expect(
      await submitCostEvidence({
        ...price,
        input: 500,
        confirm: preview?.preview,
      }),
    ).toBeUndefined();
    await create('extra', 2);
    expect(
      await submitCostEvidence({ ...price, confirm: preview?.preview }),
    ).toBeUndefined();
    const fresh = await submitCostEvidence(price);
    const applied = await submitCostEvidence({
      ...price,
      confirm: fresh?.preview,
    });
    expect(applied?.count).toBe(2);
    expect(await submitCostEvidence(price)).toBeUndefined();
    const unresolved = await costExceptions({
      gap: 'rate',
      model: 'node',
      page: 1,
    });
    expect(unresolved.items.map((r) => r.id).sort()).toEqual([
      'b',
      'boundary',
      'legacy',
    ]);
    expect(
      (
        await db().query('SELECT cost FROM provider_cost_ledger WHERE id=$1', [
          'a',
        ])
      ).rows[0].cost,
    ).toBeNull();
    expect(
      (
        await db().query('SELECT input_rate FROM provider_usage WHERE id=$1', [
          'a',
        ])
      ).rows[0].input_rate,
    ).toBeNull();
    await expect(
      submitCostEvidence({ ...price, revision: null }),
    ).rejects.toThrow();
    await expect(
      submitCostEvidence({ ...price, until: price.from }),
    ).rejects.toThrow();
    await expect(submitCostEvidence({ ...price, input: -1 })).rejects.toThrow();
    await expect(
      submitCostEvidence({ ...usage, input: 1.5 }),
    ).rejects.toThrow();
  });
  it('adds one exact supplier receipt, rejects races, and reverses the evidence without touching customer charges', async () => {
    const preview = await submitCostEvidence(usage);
    expect(preview?.count).toBe(1);
    const results = await Promise.all(
      [1, 2].map(() =>
        submitCostEvidence({ ...usage, confirm: preview?.preview }),
      ),
    );
    const applied = results.filter(Boolean);
    expect(applied).toHaveLength(1);
    expect(
      await submitCostEvidence({ ...usage, attempt: 'extra' }),
    ).toBeUndefined();
    expect(
      (
        await db().query(
          "SELECT cost::float8 FROM provider_cost_ledger WHERE id='a'",
        )
      ).rows[0].cost,
    ).toBe(1);
    expect(
      (await db().query("SELECT usage_known FROM provider_usage WHERE id='a'"))
        .rows[0].usage_known,
    ).toBe(false);
    expect(
      (await db().query('SELECT id FROM wallet_transactions')).rowCount,
    ).toBe(0);
    expect(
      await withdrawEvidence({ batch: applied[0]?.batch, reason: '测试撤回' }),
    ).toBe(1);
    expect(
      (await db().query("SELECT cost FROM provider_cost_ledger WHERE id='a'"))
        .rows[0].cost,
    ).toBeNull();
  });
  it('does not reprice by current rate and surfaces a zero-token confirmed receipt explicitly', async () => {
    await create('now', null, new Date().toISOString());
    await db().query(
      "INSERT INTO provider_rates(model_id,input_rate,output_rate) VALUES('node',103,209)",
    );
    expect((await costReport()).summary).toMatchObject({
      unknown: 1,
      unpriced: 1,
      priced: 0,
    });
    for (const kind of ['usage', 'rate']) {
      const data = {
        kind,
        model: 'node',
        revision: null,
        attempt: 'now',
        input: 0,
        output: 0,
        reference: kind + '-now',
      };
      expect(
        (
          await submitCostEvidence({
            ...data,
            confirm: (await submitCostEvidence(data))?.preview,
          })
        )?.count,
      ).toBe(1);
    }
    expect((await costReport()).summary).toMatchObject({
      unknown: 0,
      unpriced: 0,
      priced: 1,
      chat: 0,
    });
  });
});

import { it, expect } from 'vitest';
import { isolatedDatabase } from '../../isolated-db.js';
import { costReport } from '#modules/billing/provider-costs';
import { submitCostEvidence } from '#modules/billing/cost-evidence';
import {
  estimatedCost,
  publicEstimates,
} from '#modules/billing/public-estimates';
import {
  startBackgroundAttempt,
  endBackgroundAttempt,
} from '#modules/billing/model-attempts';
import { legacyEstimateBasis } from '#infrastructure/migrations/versions/0127-deepseek-estimates';

isolatedDatabase('DeepSeek public estimates, in CNY only', (db) => {
  const seed = async (
    id: string,
    model: string,
    url: string | null = 'https://api.deepseek.com/v1',
  ) => {
    await db().query(
      `INSERT INTO official_model_configs(id,model_key,pi_api,display_name,model_name,enabled,base_url)
      VALUES($1,$1,'openai-completions',$1,$2,true,$3)`,
      [id, model, url],
    );
    await db().query(
      "INSERT INTO official_model_pool_nodes(model_config_id,pool_id) VALUES($1,'default')",
      [id],
    );
  };
  const record = async (
    id: string,
    node: string,
    at: string,
    cache: number | null,
    known = true,
  ) => {
    await db().query(
      `INSERT INTO provider_usage(id,model_id,purpose,attempt_status,input_tokens,output_tokens,usage_known,created_at,cache_read_tokens,model_revision,estimated_input)
      VALUES($1,$2,'chat','success',$3,$4,$5,$6,$7,1,9000)`,
      [id, node, known ? 1000000 : 0, known ? 250000 : 0, known, at, cache],
    );
    return (
      await db().query(
        'SELECT *,estimate_cny::float8 AS price FROM provider_public_estimates WHERE id=$1',
        [id],
      )
    ).rows[0];
  };
  it('separates a known cache hit from total input, including boundary times and holidays', async () => {
    const empty = await estimatedCost(db());
    expect(empty).toMatchObject({
      amount: null,
      average: null,
      daily: null,
      calls: 0,
      models: [],
      purposes: [],
    });
    expect(empty.series).toHaveLength(30);
    await seed('flash', 'deepseek-flash');
    for (const [time, price] of [
      ['2026-12-25 08:59:59+08', 1.51],
      ['2026-12-25 09:00+08', 3.02],
      ['2026-12-25 12:00+08', 1.51],
      ['2026-12-25 14:00+08', 3.02],
      ['2026-12-25 18:00+08', 1.51],
      ['2026-12-26 10:00+08', 1.51],
      ['2026-10-01 10:00+08', 1.51],
      ['2027-02-08 10:00+08', 1.51],
      ['2026-12-25 01:00Z', 3.02],
    ] as const)
      expect((await record(time, 'flash', time, 500000)).price).toBe(price);
    expect(
      (await record('flash-before', 'flash', '2026-09-09 12:00+08', null))
        .price,
    ).toBeNull();
    expect(
      (await record('miss', 'flash', '2026-12-26 10:00+08', null)).price,
    ).toBe(2);
    expect(
      (await record('bad-cache', 'flash', '2026-12-26 10:00+08', 1100000))
        .price,
    ).toBe(2);
    expect(
      (await record('hit', 'flash', '2026-12-26 10:00+08', 1000000)).price,
    ).toBe(1.02);
    await db().query(
      "UPDATE official_model_configs SET model_name='deepseek-v4-pro' WHERE id='flash'",
    );
    expect(
      (
        await db().query(
          "SELECT tier FROM provider_public_estimates WHERE id='hit'",
        )
      ).rows[0].tier,
    ).toBe('Flash');
    expect((await record('pro', 'flash', '2026-12-26 10:00+08', 0)).price).toBe(
      7.875,
    );
    expect(
      (await record('pro-peak', 'flash', '2026-12-25 10:00+08', 1000000)).price,
    ).toBe(7.05);
  });
  it('does not apply Flash pricing to unrelated models or reinterpret a purchase price in credits', async () => {
    await seed('other', 'private-flash-test');
    await seed('proxy', 'deepseek-v4.1-flash', 'https://example.invalid/v1');
    await db().query(
      "INSERT INTO provider_rates(model_id,input_rate,output_rate) VALUES('proxy',4,8)",
    );
    const time = '2026-12-26 10:00+08';
    expect((await record('non', 'other', time, null)).price).toBeNull();
    const proxy = await record('proxy-1', 'proxy', time, null);
    expect(proxy).toMatchObject({
      price: 2,
      tier: 'Flash',
      direct_deepseek: false,
    });
    expect(
      (
        await db().query(
          "SELECT cost::float8 FROM provider_cost_ledger WHERE id='proxy-1'",
        )
      ).rows[0].cost,
    ).toBe(6);
    expect(await record('missing', 'proxy', time, null, false)).toMatchObject({
      price: 0.009,
      output_total: null,
      method: 'dispatch',
    });
    const receipt = {
      kind: 'usage',
      attempt: 'missing',
      model: 'proxy',
      revision: 1,
      input: 40000,
      output: 10000,
      reference: 'test-receipt',
    };
    const estimate = await submitCostEvidence(receipt);
    await submitCostEvidence({ ...receipt, confirm: estimate!.preview });
    expect(
      (
        await db().query(
          "SELECT estimate_cny::float8 AS price FROM provider_public_estimates WHERE id='missing'",
        )
      ).rows[0].price,
    ).toBe(0.08);
    expect(
      (
        await db().query(
          "SELECT usage_known,input_tokens::int FROM provider_usage WHERE id='missing'",
        )
      ).rows[0],
    ).toEqual({ usage_known: false, input_tokens: 0 });
    expect(
      (await db().query('SELECT id FROM wallet_transactions')).rows,
    ).toHaveLength(0);
  });
  it('excludes dispatching work and keeps background estimates out of the original usage', async () => {
    await seed('preview-node', 'deepseek-v4.1-flash', null);
    await db().query(
      "UPDATE official_model_pool_settings SET enabled=true WHERE id='default'",
    );
    await startBackgroundAttempt(
      'preview',
      { modelConfigId: 'preview-node', revision: 1 },
      'preview',
      undefined,
      1200,
    );
    expect(
      (
        await db().query(
          "SELECT * FROM provider_public_estimates WHERE id='preview'",
        )
      ).rows,
    ).toHaveLength(0);
    await endBackgroundAttempt('preview', {
      input: 0,
      output: 0,
      known: false,
      outcome: 'failure',
      estimatedOutput: 50,
    });
    expect(
      (
        await db().query(
          "SELECT input_total::int,output_total::int,usage_known FROM provider_public_estimates WHERE id='preview'",
        )
      ).rows[0],
    ).toMatchObject({
      input_total: 1200,
      output_total: 50,
      usage_known: false,
    });
    const actual = await costReport();
    expect(await estimatedCost(db())).toMatchObject({
      amount: actual.deepseek.total,
    });
    const board = await estimatedCost(db(), 7);
    expect(board.series).toHaveLength(7);
    if (board.hourly.length)
      expect(board.hourly.reduce((total, r) => total + r.calls, 0)).toBe(
        board.calls,
      );
    expect((await estimatedCost(db(), 1)).hourly).toEqual([]);
    expect(board.models.reduce((total, r) => total + r.amount, 0)).toBeCloseTo(
      board.amount!,
      8,
    );
    expect(board.purposes.reduce((total, r) => total + r.calls, 0)).toBe(
      board.calls,
    );
    expect(board.series.reduce((total, r) => total + r.calls, 0)).toBe(
      board.calls,
    );
    expect(board.average).toBeCloseTo(board.amount! / board.calls, 8);
    expect(board.daily).toBeCloseTo(board.amount! / 7, 8);
    expect(board.purposes.find((r) => r.label === 'preview')).toMatchObject({
      calls: 1,
    });
    expect(JSON.stringify(board)).not.toMatch(
      /_price|_token|source|cache|method|revision|secret|inputs|outputs/,
    );
    expect((await estimatedCost(db(), 1)).series[0].label).toBe('00:00');
    expect((await estimatedCost(db(), 90)).series).toHaveLength(90);
    expect((await estimatedCost(db(), 30, true)).series).toHaveLength(30);
    expect(actual.deepseek.currency).toBe('CNY');
    expect(actual.deepseek.calls).toBe(actual.summary.calls);
    expect((await publicEstimates(db(), 30, true)).calls).toBe(
      actual.deepseek.calls,
    );
    await expect(publicEstimates(db(), 0)).rejects.toThrow('天数');
  });
  it('uses a retained first question plus median overhead and never assigns a later retry to the failed dispatch', async () => {
    await db().query(`INSERT INTO users(id,created_at) VALUES('u',now());
   INSERT INTO chat_sessions(id,user_id,account_id) VALUES('s','u','web:u');
   INSERT INTO messages(id,session_id,account_id,user_id,sender,sender_name,content,timestamp)
     SELECT 'q'||i,'s','web:u','u','u','u',repeat('问',i),now() FROM generate_series(1,4)i;
   INSERT INTO agent_requests(request_id,execution_id,owner_user_id,user_message_id,account_id,session_id,state,deadline_at,input,runtime)
     SELECT 't'||i,'e'||i,'u','q'||i,'web:u','s','completed',now(),'{}','{"poolNodes":[{"modelConfigId":"proxy","revision":1,"model":"deepseek-flash"}]}' FROM generate_series(1,4)i;
   INSERT INTO provider_usage(id,model_id,request_id,purpose,attempt_status,input_tokens,output_tokens,usage_known,model_revision,created_at)
    SELECT 'a'||i,'proxy','t'||i,'chat','completed',CASE WHEN i<4 THEN 3000+i ELSE 0 END,0,i<4,1,now() FROM generate_series(1,4)i;
   INSERT INTO provider_usage(id,model_id,request_id,purpose,attempt_status,input_tokens,output_tokens,usage_known,model_revision,created_at)
    VALUES('retry','proxy','t4','chat','success',12000,350,true,1,now()+interval '1 second')`);
    const past = await db().query(
      `WITH past AS (${legacyEstimateBasis}) SELECT estimated_model,estimated_input::int,estimated_output,estimate_method FROM past WHERE id='a4'`,
    );
    expect(past.rows[0]).toEqual({
      estimated_model: 'deepseek-flash',
      estimated_input: 3004,
      estimated_output: null,
      estimate_method: 'median',
    });
  });
});

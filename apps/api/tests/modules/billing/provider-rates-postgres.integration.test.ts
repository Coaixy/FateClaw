import { it, expect } from 'vitest';
import { isolatedDatabase } from '../../isolated-db.js';
import { costReport, setRate } from '#modules/billing/provider-costs';
isolatedDatabase('provider rates and price history', (db) => {
  it('freezes supplier costs for every call', async () => {
    await db()
      .query(`INSERT INTO provider_rates(model_id,input_rate,output_rate) VALUES ('abc',10,20);
      INSERT INTO model_calls(id,model_id,purpose,input_tokens,output_tokens,usage_known) VALUES
      ('test','abc','preview',100000,200000,true),('missing','unknown','preview',100,200,true),
      ('unbilled-attempt','abc','chat',100000,0,true);
      UPDATE provider_rates SET input_rate=500;
      `);
    const report = await costReport();
    expect(report.summary).toMatchObject({
      chat: 1,
      preview: 5,
      incomplete: 1,
      chat_unknown: 0,
      preview_unknown: 1,
      memory_unknown: 0,
    });
    await db()
      .query(`INSERT INTO model_nodes(id,model_key,pi_api,auth_mode,display_name,model_name)
      VALUES ('rated','rated','openai-responses','openai_api_key','test','model');
`);
    const rate = (await costReport()).rates.find((row) => row.id === 'rated');
    expect(await setRate(rate.id, 1, 2, rate.revision)).toBe(1);
    expect(await setRate(rate.id, 3, 4, rate.revision + 1)).toBe(0);
    expect(
      (await costReport()).rates.find((row) => row.id === 'rated'),
    ).toMatchObject({ input: 1, output: 2 });
  });
});

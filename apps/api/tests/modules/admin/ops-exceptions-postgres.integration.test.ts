import { it, expect } from 'vitest';
import { isolatedDatabase } from '../../isolated-db.js';
import { listExceptions, updateException } from '#modules/admin/ops-exceptions';

isolatedDatabase('read-only incident sources and operator follow-up', (db) => {
  it('excludes priced-by-estimate calls, private bodies and live work, and includes actual exceptions', async () => {
    await db().query(`INSERT INTO users(id,created_at) VALUES('ops',now());
    INSERT INTO memory_scopes(id,owner_user_id,actor_key,audience_key) VALUES('root','ops','user:ops','owner:ops');
    INSERT INTO memory_jobs(id,owner_user_id,scope_id,kind,state,job_key,event_type,epoch,error_code)
      VALUES('memory-run','ops','root','extract','failed','job','test',1,'MEMORY_MODEL_FAILED');
    INSERT INTO billing_request_reservations(request_id,user_id,year_month,updated_at)
      VALUES('stale','ops','2026-12',now()-interval '11 minutes'),('fresh','ops','2026-12',now());
    INSERT INTO agent_requests(request_id,execution_id,account_id,session_id,owner_user_id,state,engine,outcome,deadline_at,input,runtime)
      VALUES('lost','exec','web:ops','s1','ops','completed','shared','success',now(),'{"private":"no-copy"}','{}'),
        ('active','live','web:ops','s2','ops','queued','shared',NULL,now()+interval '1 minute','{}','{}');
    INSERT INTO turn_steps(request_id,execution_epoch,step_no,event) VALUES('lost',1,1,'{"tool_status":"failed","tool_name":"read"}');
    INSERT INTO official_model_configs(id,model_key,pi_api,display_name,model_name,enabled)
      VALUES('ds','ds','openai-completions','DS','deepseek-flash',true);
    INSERT INTO provider_usage(id,model_id,purpose,usage_known,input_tokens,output_tokens,attempt_status,estimated_input)
      VALUES('covered','ds','chat',true,500,12,'success',null),('estimated','ds','chat',false,0,0,'cancelled',200),
       ('unknown','x','chat',false,0,0,'unknown',null),('failed','ds','chat',false,0,0,'failure',100);
    INSERT INTO recharge_orders(id,user_id,trade_id,pay_type,status,amount_coins,credit_status)
      VALUES('paid',NULL,'trade','wechat','paid',10,'reconciliation_required')`);
    const report = await listExceptions({});
    expect(report.items.map((r) => r.kind).sort()).toEqual([
      'billing',
      'delivery',
      'memory',
      'model',
      'order',
      'provider',
      'skill',
    ]);
    expect(JSON.stringify(report)).not.toMatch(
      /no-copy|covered|estimated|fresh|web:ops/,
    );
    expect((await listExceptions({ kind: 'provider' })).total).toBe(1);
    expect((await listExceptions({ limit: 2, page: 2 })).items).toHaveLength(2);
  });
  it('protects follow-up status from concurrent updates and keeps the original receipt unchanged', async () => {
    const change = {
      kind: 'provider',
      id: 'unknown',
      status: 'investigating',
      note: '等待核实',
      assignee: '测试',
    };
    const both = await Promise.allSettled([
      updateException(change),
      updateException(change),
    ]);
    expect(both.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const state = (await listExceptions({ status: 'investigating', q: '测试' }))
      .items[0];
    expect(state.id).toBe('unknown');
    await expect(
      updateException({ ...change, id: 'not-present' }),
    ).rejects.toMatchObject({ statusCode: 409 });
    await updateException({
      ...change,
      status: 'resolved',
      version: state.version,
    });
    expect((await listExceptions({ status: 'resolved' })).total).toBe(1);
    expect(
      (
        await db().query(
          "SELECT usage_known FROM provider_usage WHERE id='unknown'",
        )
      ).rows[0].usage_known,
    ).toBe(false);
  });
});

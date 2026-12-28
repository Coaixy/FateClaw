import { it, expect } from 'vitest';
import { isolatedDatabase } from '../../isolated-db.js';
import { opsMetrics } from '#modules/admin/ops-metrics';

isolatedDatabase(
  'operational metrics based on sessions and eligible cohorts',
  (db) => {
    it('distinguishes empty data, missing prices, follow-ups and returning users', async () => {
      expect(await opsMetrics(30)).toMatchObject({
        turns: 0,
        avg_provider_cost: null,
        avg_turn_cny: null,
        eligible_1: 0,
      });
      await db()
        .query(`INSERT INTO model_nodes(id,model_key,pi_api,auth_mode,display_name,model_name,enabled)
     VALUES('flash','flash','openai-completions','openai_api_key','test','deepseek-flash',true);
    INSERT INTO users(id,created_at) SELECT id,now() FROM unnest('{a,b,c,d}'::text[]) id;
    INSERT INTO chat_sessions(id,user_id) VALUES('s1','a'),('s2','b'),('s3','c'),('s4','d');
    CREATE TEMP TABLE samples AS SELECT *
     FROM (VALUES ('t1','a','s1',12,'{}','success'),('t2','a','s1',11,'{"answered":true}','success'),
      ('t3','a','s1',5,'{"boardOrigin":"selected"}','success'),('t4','b','s2',2,'{}','fact_conflict'),
      ('t5','c','s3',45,'{}','success'),('t6','c','s3',4,'{}','success'),('t7','d','s4',0,'{}','success')
     ) x(id,owner,s,age,decision,outcome);
    INSERT INTO messages(id,session_id,user_id,role,content)
     SELECT id||role,s,owner,role,'metrics' FROM samples CROSS JOIN unnest('{user,assistant}'::text[]) role;
    INSERT INTO turns(request_id,execution_id,owner_user_id,session_id,user_message_id,final_message_id,delivered_at,state,created_at,deadline_at,input,runtime,memory_scope,decision,outcome)
     SELECT id,id,owner,s,id||'user',id||'assistant',now(),'completed',now()-age*interval '1 day',now(),'{}','{}','{}',decision::jsonb,outcome FROM samples;
    INSERT INTO model_calls(id,model_id,request_id,purpose,input_tokens,output_tokens,usage_known,attempt_status)
     VALUES ('c1','other','t7','chat',300,50,true,'success')`);
      const first = await opsMetrics(30);
      expect(first).toMatchObject({
        turns: 6,
        completed: 5,
        first_turns: 3,
        first_answers: 2,
        form_replies: 1,
        followups: 2,
        board_reuse: 1,
        board_reuse_success: 1,
        sessions: 4,
        followup_sessions: 2,
        retained_1: 1,
        eligible_1: 1,
        retained_7: 1,
        eligible_7: 1,
        fact_conflicts: 1,
        avg_provider_cost: null,
        avg_turn_cny: null,
        cost_gaps: 1,
      });
      await db()
        .query(`INSERT INTO model_calls(id,model_id,request_id,purpose,input_tokens,output_tokens,usage_known,attempt_status)
     VALUES ('c2','flash','t3','chat',1000,100,true,'failure'),('c3','flash','t3','chat',1000,100,true,'success'),
       ('c4','flash','t7','chat',1000,100,true,'success'),('c5','flash',null,'preview',1000,100,true,'success')`);
      const second = await opsMetrics(30);
      expect(second.cost_turns).toBe(1);
      expect(second.estimate).toEqual({
        total: expect.any(Number),
        covered: 4,
      });
      expect(second).not.toHaveProperty('disclaimer');
      expect(second.avg_turn_cny).toBeCloseTo(second.avg_provider_cost! * 2, 7);
      expect((await opsMetrics(7)).first_answers).toBe(1);
      expect((await opsMetrics(1)).turns).toBe(1);
    });
  },
);

import { randomUUID } from 'node:crypto';
import { getDbPool } from '#infrastructure/db-pool';
import { storeMessage } from '#infrastructure/repositories/chat-repository';
import { transaction } from '#infrastructure/transaction';
import {
  createMemoryAdmissionScope,
  captureMemorySource,
} from '#modules/memory/repository';

export async function seedMemoryUsers() {
  await getDbPool()
    .query(`TRUNCATE users,memory_daily_budgets,model_calls CASCADE;
 INSERT INTO users(id,created_at) VALUES('owner',now()),('other',now());
 INSERT INTO chat_sessions(id,user_id,title) VALUES('session-a','owner','备考安排'),('session-b','owner','饮食记录'),('session-other','other','其他用户的会话');
 INSERT INTO memory_settings(owner_user_id,learning_enabled,recall_enabled,chat_editing_enabled) SELECT id,true,true,true FROM users;
 UPDATE memory_control SET enabled=true,revision=1;`);
}

export async function memoryStatement(
  content: string,
  sessionId = 'session-a',
  observedAt = new Date().toISOString(),
  metadata?: Record<string, unknown>,
  options: { active?: boolean; uncaptured?: boolean; id?: string } = {},
) {
  return transaction(async (db) => {
    const ownerUserId = sessionId === 'session-other' ? 'other' : 'owner';
    const requestId = randomUUID(),
      executionId = randomUUID(),
      messageId = options.id ?? randomUUID();
    const scope = await createMemoryAdmissionScope(db, {
      ownerUserId,
      sessionId,
    });
    const base = {
      user_id: ownerUserId,
      session_id: sessionId,
      timestamp: observedAt,
    };
    await storeMessage(
      {
        ...base,
        id: messageId,
        role: 'user',
        content,
        metadata: { request_id: requestId, ...metadata },
      },
      db,
    );
    if (!options.active)
      await storeMessage(
        {
          ...base,
          id: messageId + '-answer',
          role: 'assistant',
          content: '答复',
        },
        db,
      );
    const input = {
      userMessage: content,
      ...(options.active ? { memoryAction: 'remember' } : {}),
    };
    await db.query(
      `INSERT INTO turns(request_id,owner_user_id,session_id,user_message_id,final_message_id,delivered_at,
    state,input,runtime,memory_scope,execution_id,execution_epoch,lease_until,deadline_at)
    VALUES($1,$2,$3,$4,$5,CASE WHEN $5::text IS NOT NULL THEN now() END,$6,$7,'{}',$8,$9,1,now()+interval '1 minute',now()+interval '2 minutes')`,
      [
        requestId,
        ownerUserId,
        sessionId,
        messageId,
        options.active ? null : messageId + '-answer',
        options.active ? 'running' : 'completed',
        input,
        scope,
        executionId,
      ],
    );
    const source = options.uncaptured
      ? null
      : await captureMemorySource(db, {
          scope,
          requestId,
          messageId,
          sessionId,
          content,
          observedAt,
          interactiveAnswer: metadata?.interactive_answer === true,
        });
    return {
      requestId,
      executionId,
      messageId,
      scope,
      sourceId: source?.id,
      input,
    };
  });
}

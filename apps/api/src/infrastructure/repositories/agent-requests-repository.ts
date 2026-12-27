import { freezeTurn, enqueueTurn } from '#runtime/turns/admit';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { getDbPool } from '#infrastructure/db-pool';
import {
  initializeChatSessionTitleFromQuestion,
  storeMessage,
} from './chat-repository.js';
import { InvalidAiChatPayloadError } from '#shared/ipc-errors';
import type { AiChatSubmission } from '#runtime/request-types';
import type { LlmRuntimeSnapshot } from '#runtime/ipc-payloads';
import {
  createMemoryAdmissionScope,
  captureMemorySource,
} from '#modules/memory/repository';
import { getPiSessionBase } from './pi-session-frames-repository.js';
import { MemoryError } from '#modules/memory/domain';
import { SessionBillingConflict } from '#modules/billing/session-billing';
import { captureCapabilities } from '#modules/agent/capabilities';

export const REQUEST_OWNER = randomUUID();
export type StoredRuntime = Omit<LlmRuntimeSnapshot, 'apiKey' | 'poolNodes'> & {
  poolNodes?: Array<
    Omit<NonNullable<LlmRuntimeSnapshot['poolNodes']>[number], 'apiKey'>
  >;
};
export interface DurableRequest {
  request_id: string;
  execution_id: string;
  account_id: string;
  session_id: string;
  owner_user_id: string;
  user_message_id: string | null;
  engine?: string;
  memory_scope?: import('@fateclaw/contracts/memory').MemoryRequestScope | null;
  // Old JSON documents carried the same wallet alongside retired membership flags.
  input: AiChatSubmission & {
    entitlementSnapshot?: AiChatSubmission['walletSnapshot'];
  };
  runtime: StoredRuntime;
  state: string;
  deadline_at: Date | string;
  cancel_requested_at: Date | null;
  result: unknown;
}

export function durableSubmissionInput(
  input: AiChatSubmission,
): AiChatSubmission {
  // Only request data crosses this boundary; credentials stay in their owning source.
  return {
    accountId: input.accountId,
    sessionId: input.sessionId,
    requestId: input.requestId,
    userMessageId: input.userMessageId,
    userMessage: input.userMessage,
    inputKind: input.inputKind,
    questionReply: input.questionReply,
    pastedBoard: input.pastedBoard,
    history: input.history,
    sessionBoardContexts: input.sessionBoardContexts,
    newChartPair: input.newChartPair,
    maxChargeCoins: input.maxChargeCoins,
    chartMode: input.chartMode,
    memoryAction: input.memoryAction,
    skipMemory: input.skipMemory,
    formChart: input.formChart,
    piSessionBase: input.piSessionBase,
    userName: input.userName,
    assistantName: input.assistantName,
    personaPrompt: input.personaPrompt,
    memoryScope: input.memoryScope,
    capabilities: input.capabilities,
    walletSnapshot: input.walletSnapshot,
    waitForResponse: false,
  };
}

export async function admitAgentRequest(args: {
  input: AiChatSubmission;
  requestId: string;
  ownerUserId: string;
  runtime: LlmRuntimeSnapshot;
  deadlineAt: number;
  shared?: boolean;
  registerBilling?: (client: pg.PoolClient) => Promise<void>;
}): Promise<string> {
  if (
    args.runtime.poolKey === 'benefit' ||
    args.runtime.source !== 'official' ||
    args.runtime.billingMode !== 'metered'
  )
    throw new SessionBillingConflict('当前仅支持官方按量服务');
  const { apiKey: _credential, poolNodes, ...baseRuntime } = args.runtime;
  const runtime: StoredRuntime = {
    ...baseRuntime,
    ...(poolNodes
      ? { poolNodes: poolNodes.map(({ apiKey: _key, ...node }) => node) }
      : {}),
  };
  const client = await getDbPool().connect();
  let discardClient = false;
  try {
    await client.query('BEGIN');
    if (args.shared) {
      // Preserve wallet -> memory -> session ordering across admission and dispatch.
      await client.query("SET LOCAL lock_timeout='3s'");
      const owner = await client.query(
        'SELECT id FROM users WHERE id=$1 FOR UPDATE',
        [args.ownerUserId],
      );
      if (!owner.rowCount) throw new Error('用户不存在');
    }
    if (args.input.messageToPersist || args.input.memoryMode === 'disabled') {
      const metadata = args.input.messageToPersist?.metadata;
      const preparedScope = args.input.memoryScope;
      args.input.memoryScope = await createMemoryAdmissionScope(client, {
        ownerUserId: args.ownerUserId,
        sessionId: args.input.sessionId,
        metadata:
          args.input.memoryMode === 'disabled'
            ? {
                source_channel: 'openapi',
                api_key_id: args.input.memoryActorId ?? args.input.sessionId,
              }
            : metadata &&
                typeof metadata === 'object' &&
                !Array.isArray(metadata)
              ? (metadata as Record<string, unknown>)
              : null,
      });
      if (
        preparedScope &&
        (
          [
            'scopeId',
            'actorKey',
            'audienceKey',
            'subjectId',
            'epoch',
            'contextGeneration',
            'contextAudience',
            'bindingRevision',
          ] as const
        ).some((key) => preparedScope[key] !== args.input.memoryScope![key])
      )
        throw new MemoryError(
          '会话身份或上下文已变化，请重新发送消息',
          409,
          'MEMORY.PREPARATION_CHANGED',
        );
      if (args.input.skipMemory || args.input.memoryMode === 'disabled')
        args.input.memoryScope = {
          ...args.input.memoryScope,
          ...(args.input.skipMemory ? { ownerAudience: false } : {}),
          learningEnabled: false,
          recallEnabled: false,
          chatEditingEnabled: false,
          ownerMemoryAccess: false,
        };
      if (args.input.piSessionBase !== undefined)
        args.input.piSessionBase =
          (await getPiSessionBase(
            args.input.sessionId,
            args.input.accountId,
            args.input.memoryScope.contextAudience ?? '',
            client,
          )) ?? null;
    }
    if (runtime.poolKey) {
      const session = await client.query<{ model_pool_key: string }>(
        `SELECT model_pool_key FROM chat_sessions
        WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL FOR UPDATE`,
        [args.input.sessionId, args.ownerUserId],
      );
      if (session.rows[0]?.model_pool_key !== runtime.poolKey)
        throw new SessionBillingConflict(
          '会话计费方式已变化，请确认后重新发送',
        );
      const active = await client.query(
        "SELECT 1 FROM agent_requests WHERE session_id=$1 AND request_id<>$2 AND state IN ('queued','dispatched','running','result_ready') LIMIT 1",
        [args.input.sessionId, args.requestId],
      );
      if (active.rowCount)
        throw new SessionBillingConflict('会话正在处理其他请求');
    }
    if (args.shared && runtime.poolRevision !== undefined) {
      // A joint release serializes on this row. Do not mix an earlier quoted
      // model with the next persona and skill catalogue after a concurrent publish.
      const {
        rows: [current],
      } = await client.query(
        "SELECT revision, EXISTS(SELECT 1 FROM site_releases) AS managed FROM official_model_pool_settings WHERE id='default' FOR SHARE",
      );
      if (current?.managed && current.revision !== runtime.poolRevision)
        throw new SessionBillingConflict(
          '服务版本已更新，请确认价格后重新发送。',
        );
    }
    args.input.capabilities = await captureCapabilities(client);
    const decision = args.shared ? await freezeTurn(client, args) : undefined;
    const executionId = randomUUID();
    const inserted = await client.query<{ execution_id: string }>(
      `INSERT INTO agent_requests
       (request_id,execution_id,account_id,session_id,user_message_id,owner_user_id,state,input,runtime,lease_owner,lease_until,deadline_at,memory_scope)
       VALUES ($1,$2,$3,$4,$5,$6,'queued',$7,$8,$9,now()+interval '60 seconds',$10,$11)
       ON CONFLICT (request_id) DO NOTHING RETURNING execution_id`,
      [
        args.requestId,
        executionId,
        args.input.accountId,
        args.input.sessionId,
        args.input.userMessageId ?? null,
        args.ownerUserId,
        JSON.stringify(durableSubmissionInput(args.input)),
        JSON.stringify(runtime),
        REQUEST_OWNER,
        new Date(args.deadlineAt),
        args.input.memoryScope ? JSON.stringify(args.input.memoryScope) : null,
      ],
    );
    if (!inserted.rowCount)
      throw new Error('Request has already been admitted');
    if (decision)
      await enqueueTurn(client, args.requestId, args.ownerUserId, decision);
    await args.registerBilling?.(client);
    if (args.input.messageToPersist) {
      await initializeChatSessionTitleFromQuestion(
        args.input.messageToPersist,
        client,
      );
      await storeMessage(args.input.messageToPersist, client);
      if (args.input.memoryScope && !args.input.skipMemory)
        await captureMemorySource(client, {
          scope: args.input.memoryScope,
          requestId: args.requestId,
          messageId: args.input.messageToPersist.id,
          accountId: args.input.accountId,
          sessionId: args.input.sessionId,
          content: args.input.messageToPersist.content,
          interactiveAnswer:
            (
              args.input.messageToPersist.metadata as {
                interactive_answer?: boolean;
              } | null
            )?.interactive_answer === true,
          observedAt: args.input.messageToPersist.timestamp,
        });
    }
    await client.query('COMMIT');
    return executionId;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}

export async function markAgentRequestDispatched(
  requestId: string,
): Promise<boolean> {
  const result = await getDbPool().query(
    `UPDATE agent_requests SET state='dispatched', updated_at=now(),lease_until=now()+interval '60 seconds'
     WHERE request_id=$1 AND lease_owner=$2 AND state IN ('queued','dispatched')
       AND cancel_requested_at IS NULL AND deadline_at>now()`,
    [requestId, REQUEST_OWNER],
  );
  return result.rowCount === 1;
}

export async function renewAgentRequestLeases(
  requestIds: string[],
): Promise<void> {
  if (!requestIds.length) return;
  await getDbPool().query(
    `UPDATE agent_requests SET lease_until=now()+interval '60 seconds'
     WHERE request_id=ANY($1::text[]) AND lease_owner=$2 AND state IN ('queued','dispatched')`,
    [requestIds, REQUEST_OWNER],
  );
}

export async function requestAgentCancellation(
  requestId: string,
): Promise<void> {
  await getDbPool().query(
    `UPDATE agent_requests SET cancel_requested_at=COALESCE(cancel_requested_at,now()),updated_at=now()
     WHERE request_id=$1 AND state NOT IN ('completed','result_ready')`,
    [requestId],
  );
}

export async function takeRecoverableRequests(): Promise<DurableRequest[]> {
  const { rows } = await getDbPool().query<DurableRequest>(
    `WITH candidates AS (
       SELECT request_id FROM agent_requests WHERE engine='legacy' AND state <> 'completed' AND (state <> 'interrupted' OR interrupted_notified_at IS NULL)
         AND (lease_until IS NULL OR lease_until<now())
       ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED
     ) UPDATE agent_requests r SET lease_owner=$1,lease_until=now()+interval '60 seconds'
       FROM candidates c WHERE r.request_id=c.request_id RETURNING r.*`,
    [REQUEST_OWNER],
  );
  return rows;
}

export async function persistAgentFailure(
  requestId: string,
  payload: unknown,
): Promise<unknown | null> {
  const { rows } = await getDbPool().query<{ result: unknown }>(
    `UPDATE agent_requests SET state='result_ready',result=$2,lease_until=NULL,updated_at=now()
     WHERE request_id=$1 AND state IN ('queued','dispatched') AND lease_owner=$3
       AND result IS NULL RETURNING result`,
    [requestId, JSON.stringify(payload), REQUEST_OWNER],
  );
  return rows[0]?.result ?? null;
}

export async function interruptAgentRequest(
  requestId: string,
  payload: unknown,
): Promise<boolean> {
  const result = await getDbPool().query(
    `UPDATE agent_requests SET state='interrupted',result=$2,input='{}',updated_at=now()
     WHERE request_id=$1 AND state IN ('running','interrupted') AND lease_owner=$3`,
    [requestId, JSON.stringify(payload), REQUEST_OWNER],
  );
  return result.rowCount === 1;
}

interface ResultContext {
  sessionId?: string;
  ownerUserId?: string;
  userMessageId?: string;
}

function assertResultContext(
  request:
    | Pick<
        DurableRequest,
        'account_id' | 'session_id' | 'owner_user_id' | 'user_message_id'
      >
    | undefined,
  accountId: string,
  context?: ResultContext,
): void {
  if (!request) return;
  if (
    request.account_id !== accountId ||
    (context?.sessionId !== undefined &&
      context.sessionId !== request.session_id) ||
    (context?.ownerUserId !== undefined &&
      context.ownerUserId !== request.owner_user_id) ||
    (context?.userMessageId !== undefined &&
      request.user_message_id !== null &&
      context.userMessageId !== request.user_message_id)
  )
    throw new InvalidAiChatPayloadError('Result request context mismatch');
}

export async function withAgentResultDelivery(
  requestId: string,
  accountId: string,
  deliver: (client: pg.PoolClient) => Promise<string | null>,
  context?: ResultContext,
): Promise<string | null> {
  const client = await getDbPool().connect();
  let discardClient = false;
  try {
    await client.query('BEGIN');
    const admitted = await client.query<DurableRequest>(
      'SELECT account_id,session_id,owner_user_id,user_message_id,state,engine FROM agent_requests WHERE request_id=$1 FOR UPDATE',
      [requestId],
    );
    // Legacy results have no admission row; durable results must match its owner.
    assertResultContext(admitted.rows[0], accountId, context);
    if (
      admitted.rows[0]?.engine === 'shared' &&
      !['result_ready', 'completed'].includes(admitted.rows[0].state)
    )
      throw new InvalidAiChatPayloadError('No committed response');
    await client.query(
      `INSERT INTO agent_result_deliveries (request_id,account_id) VALUES ($1,$2)
       ON CONFLICT (request_id) DO NOTHING`,
      [requestId, accountId],
    );
    const { rows } = await client.query<{
      account_id: string;
      delivered: boolean;
      final_message_id: string | null;
    }>('SELECT * FROM agent_result_deliveries WHERE request_id=$1 FOR UPDATE', [
      requestId,
    ]);
    if (rows[0].account_id !== accountId)
      throw new Error('Result account mismatch');
    const finalMessageId = rows[0].delivered
      ? rows[0].final_message_id
      : await deliver(client);
    await client.query(
      `UPDATE agent_result_deliveries SET delivered=true,final_message_id=$2 WHERE request_id=$1`,
      [requestId, finalMessageId],
    );
    await client.query(
      `UPDATE agent_requests SET state='completed',input='{}',result=NULL,lease_until=NULL,updated_at=now()
       WHERE request_id=$1 AND account_id=$2`,
      [requestId, accountId],
    );
    await client.query('COMMIT');
    return finalMessageId;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}

export async function acknowledgeAgentInterruption(
  requestId: string,
): Promise<void> {
  await getDbPool().query(
    `UPDATE agent_requests SET interrupted_notified_at=now(),lease_until=NULL
     WHERE request_id=$1 AND state='interrupted'`,
    [requestId],
  );
}

/** Serialize interruption notices with actual result publication and delivery. */
export async function withAgentInterruptionDelivery(
  requestId: string,
  accountId: string,
  deliver: (client: pg.PoolClient) => Promise<string | null>,
  context?: ResultContext,
): Promise<string | null> {
  const client = await getDbPool().connect();
  let discardClient = false;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<DurableRequest>(
      'SELECT account_id,state,session_id,owner_user_id,user_message_id FROM agent_requests WHERE request_id=$1 FOR UPDATE',
      [requestId],
    );
    const request = rows[0];
    assertResultContext(request, accountId, context);
    // Missing rows are legacy in-flight requests. Never overwrite a known result.
    const finalMessageId =
      request && !['running', 'interrupted'].includes(request.state)
        ? null
        : await deliver(client);
    await client.query('COMMIT');
    return finalMessageId;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}

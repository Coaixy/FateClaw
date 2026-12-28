import { DirectPaipanError } from '#modules/chat/paipan-errors';
import { randomUUID } from 'node:crypto';
import type {
  AgentRequestData,
  LlmRuntimeSnapshot,
} from '@fateclaw/contracts/agent';
import {
  requireModelRuntime,
  type EffectiveLlmRuntimeConfig,
} from '#modules/system/system-config';
import type { NormalizedChatSessionMessageInput } from '#modules/chat/pasted-board-input';
import { SessionBillingConflict } from '#modules/billing/session-billing';
import {
  createMemoryAdmissionScope,
  captureMemorySource,
} from '#modules/memory/repository';
import { captureCapabilities } from '#modules/agent/capabilities';
import {
  getChatSession,
  initializeChatSessionTitleFromQuestion,
  storeMessage,
  touchChatSession,
} from '#infrastructure/repositories/chat-repository';
import {
  chartContext,
  findChartVersion,
  saveChartVersion,
  sessionCharts,
} from '#infrastructure/repositories/chart-repository';
import { transaction } from '#infrastructure/transaction';
import type { NewMessage } from '#shared/types';
import { normalizeOwnedChatSessionTitle } from '#shared/chat-session-title-policy';
import type { AiChatSubmission } from '#runtime/request-types';
import { QUEUE_CHANNEL, freezeTurn } from './admit.js';

export function llmRuntimeToSnapshot(
  runtime: EffectiveLlmRuntimeConfig,
): LlmRuntimeSnapshot {
  return {
    poolRevision: runtime.poolRevision,
    modelConfigId: runtime.modelConfigId,
    piApi: runtime.piApi,
    model: runtime.model,
    contextWindowTokens: runtime.contextWindowTokens,
    maxOutputTokens: runtime.maxOutputTokens,
    thinkingLevel: runtime.thinkingLevel,
    apiKey: runtime.secret,
    baseUrl: runtime.baseUrl || undefined,
    authMode: runtime.authMode,
    providerKey: runtime.providerKey,
    poolNodes: runtime.poolNodes,
    inputTokenPricePerMillionCoins: runtime.inputTokenPricePerMillionCoins,
    outputTokenPricePerMillionCoins: runtime.outputTokenPricePerMillionCoins,
  };
}

export async function submitTurn(args: {
  ownerUserId: string;
  sessionId: string;
  requestId: string;
  submission?: { id: string; hash: string };
  input: NormalizedChatSessionMessageInput;
}) {
  const { ownerUserId, sessionId, requestId, submission, input: body } = args;
  const runtime = llmRuntimeToSnapshot(await requireModelRuntime());
  const { apiKey: _key, poolNodes, ...base } = runtime;
  if (
    !poolNodes?.length ||
    !runtime.inputTokenPricePerMillionCoins ||
    !runtime.outputTokenPricePerMillionCoins
  )
    throw new SessionBillingConflict('暂时没有可用的解读服务。');
  const storedRuntime = {
    ...base,
    poolNodes: poolNodes.map(({ apiKey: _secret, ...node }) => node),
  };
  return transaction(async (db) => {
    const user = await db.query(
      'SELECT id,soul_edit_enabled FROM users WHERE id=$1 FOR UPDATE',
      [ownerUserId],
    );
    if (!user.rowCount) throw new SessionBillingConflict('用户不存在');
    if (body.memoryAction === 'soul' && !user.rows[0].soul_edit_enabled)
      throw new SessionBillingConflict('请先在个人设定中开启对话编辑。');
    const {
      rows: [session],
    } = await db.query(
      'SELECT temporary FROM chat_sessions WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL FOR UPDATE',
      [sessionId, ownerUserId],
    );
    if (!session) throw new SessionBillingConflict('当前对话不可用。');
    if (
      (
        await db.query(
          "SELECT 1 FROM turns WHERE session_id=$1 AND state<>'completed'",
          [sessionId],
        )
      ).rowCount
    )
      throw new SessionBillingConflict('会话正在处理其他请求');
    const {
      rows: [service],
    } = await db.query(
      "SELECT revision FROM model_service WHERE id='default' FOR SHARE",
    );
    if (service?.revision !== runtime.poolRevision)
      throw new SessionBillingConflict(
        '服务版本已更新，请确认价格后重新发送。',
      );
    const memoryScope = await createMemoryAdmissionScope(db, {
      ownerUserId,
      sessionId,
    });
    if (body.skipMemory || session.temporary)
      Object.assign(memoryScope, {
        profileEnabled: false,
        learningEnabled: false,
        recallEnabled: false,
        chatEditingEnabled: false,
      });
    const capabilities = await captureCapabilities(db);
    const userMessage: NewMessage = {
      id: 'aichat-' + randomUUID(),
      session_id: sessionId,
      user_id: ownerUserId,
      role: 'user',
      timestamp: new Date().toISOString(),
      content: body.content,
      metadata:
        body.inputKind === 'user_pasted_board'
          ? { kind: 'user_pasted_board', category: body.pastedBoard?.category }
          : body.interactiveAnswer
            ? { interactive_answer: true }
            : null,
    };
    const selected = [body.selectedVersionId, body.comparisonVersionId].filter(
      (v): v is string => !!v,
    );
    if (body.pastedBoard) {
      const { category, content } = body.pastedBoard;
      const saved = await saveChartVersion(db, {
        source: 'pasted',
        userId: ownerUserId,
        temporarySessionId: session.temporary ? sessionId : undefined,
        entry: {
          skill: 'user-pasted-board::' + category,
          output: content,
          artifactTitle: '自贴盘面: ' + category,
          artifactData: { category, content, source: 'user_pasted_board' },
        },
      });
      userMessage.chart_version_id = saved.version_id;
      selected.push(saved.version_id);
    }
    const boards = [];
    if (selected.length) {
      for (const id of selected) {
        const version = await findChartVersion(ownerUserId, id, sessionId, db);
        const board = version && chartContext(version);
        if (!board)
          throw new DirectPaipanError(
            'PAIPAN.PARAM_INVALID',
            '原盘不可用，请重新选择。',
            404,
          );
        boards.push({
          ...board,
          selectedByUser: !body.pastedBoard,
          isCurrent: boards.length === 0,
        });
      }
    } else if (body.chartMode !== 'new' && !body.newChartPair) {
      for (const version of await sessionCharts(ownerUserId, sessionId, db, {
        limit: 8,
      })) {
        const board = chartContext(version);
        if (board) boards.push({ ...board, isCurrent: boards.length === 0 });
      }
    }
    const input: AiChatSubmission = {
      userMessage: body.content,
      history: [],
      submission,
      sessionId,
      userMessageId: userMessage.id,
      messageToPersist: userMessage,
      memoryScope,
      capabilities,
      inputKind: body.inputKind,
      sessionBoardContexts: boards,
      questionId: body.questionId,
      questionAnswers: body.questionAnswers,
      skipMemory: session.temporary || body.skipMemory,
      memoryAction: body.memoryAction,
      maxChargeCoins: body.maxChargeCoins,
      newChartPair: body.newChartPair,
      chartMode: body.chartMode,
    };
    const decision = await freezeTurn(db, {
      input,
      ownerUserId,
      requestId,
      runtime,
    });
    const storedInput: Omit<
      AgentRequestData,
      'history' | 'userMessage' | 'sessionBoardContexts'
    > = {
      inputKind: input.inputKind,
      capabilities: input.capabilities,
      formChart: input.formChart,
      questionReply: input.questionReply,
      skipMemory: input.skipMemory,
      memoryAction: input.memoryAction,
      maxChargeCoins: input.maxChargeCoins,
      newChartPair: input.newChartPair,
      chartMode: input.chartMode,
    };
    await initializeChatSessionTitleFromQuestion(userMessage, db);
    await storeMessage(userMessage, db);
    await db.query(
      `INSERT INTO turns(request_id,execution_id,session_id,user_message_id,owner_user_id,state,input,runtime,
     deadline_at,memory_scope,decision,submission_id,input_hash)
   VALUES($1,$2,$3,$4,$5,'queued',$6,$7,clock_timestamp()+interval '8 minutes',$8,$9,$10,$11)`,
      [
        requestId,
        randomUUID(),
        sessionId,
        userMessage.id,
        ownerUserId,
        storedInput,
        storedRuntime,
        memoryScope,
        decision,
        submission?.id ?? null,
        submission?.hash ?? null,
      ],
    );
    let position = 0;
    for (const board of input.sessionBoardContexts ?? []) {
      if (!board.isCurrent && !board.selectedByUser) continue;
      await db.query(
        'INSERT INTO turn_charts(request_id,user_id,version_id,position,origin) VALUES($1,$2,$3,$4,$5)',
        [
          requestId,
          ownerUserId,
          board.versionId,
          ++position,
          body.pastedBoard
            ? 'pasted'
            : board.selectedByUser
              ? 'selected'
              : 'current',
        ],
      );
    }
    const registered = await db.query(
      `INSERT INTO turn_charges(request_id,wallet_id,model_config_id,input_rate,output_rate,max_charge_coins)
    SELECT $1,id,$3,$4,$5,$6 FROM wallets WHERE user_id=$2 AND closed_at IS NULL`,
      [
        requestId,
        ownerUserId,
        runtime.modelConfigId,
        runtime.inputTokenPricePerMillionCoins,
        runtime.outputTokenPricePerMillionCoins,
        input.maxChargeCoins ?? null,
      ],
    );
    if (!registered.rowCount) throw new SessionBillingConflict('钱包不可用。');
    if (!input.skipMemory && !session.temporary)
      await captureMemorySource(db, {
        scope: memoryScope,
        requestId,
        messageId: userMessage.id,
        sessionId,
        content: userMessage.content,
        interactiveAnswer: body.interactiveAnswer === true,
        observedAt: userMessage.timestamp,
      });
    await touchChatSession(sessionId, db);
    await db.query('SELECT pg_notify($1,$2)', [QUEUE_CHANNEL, requestId]);
    return normalizeOwnedChatSessionTitle(
      (await getChatSession(sessionId, db))?.title,
    );
  });
}

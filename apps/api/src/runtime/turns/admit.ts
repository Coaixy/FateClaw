import { liveReleaseKey } from '#modules/agent/release-identity';
import { TurnRejected } from './failures.js';
import { applyChartClock } from '#modules/chat/chart-input';
import { getPaipanRegistryEntry } from '#modules/chat/paipan-registry';
import { normalizeChartParameters } from '#modules/chat/paipan-runtime';
import { chartField, questionChartInput } from '@fateclaw/contracts/chat';
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { LlmRuntimeSnapshot } from '@fateclaw/contracts/agent';
import {
  nativeChatQuestions,
  validTurnLimit,
  legacyBranchAnswer,
  resolveQuestionAnswers,
} from '@fateclaw/contracts/chat';
import { LOW_BALANCE_CONCURRENCY_THRESHOLD_COINS } from '#infrastructure/config';
import { getUserByIdUsing } from '#infrastructure/repositories/users-repository';
import {
  expireLockedGrants,
  pendingExposure,
  normalizeUserCoins,
} from '#infrastructure/repositories/wallet-repository';
import { roundCoinsToCents } from '#shared/balance-coins';
import { walletBalanceSummary } from '#modules/billing/wallet';
import { SessionBillingConflict } from '#modules/billing/session-billing';
import type { AiChatSubmission } from '#runtime/request-types';

export const QUEUE_CHANNEL = 'letfate_turns';
export async function lockTurnBudget(db: PoolClient, userId: string) {
  const user = await getUserByIdUsing(db, userId, { forUpdate: true });
  if (!user) throw new Error('用户不存在');
  const balance = normalizeUserCoins(user);
  if (balance.bonus_coins > 0) {
    const expired = await expireLockedGrants(db, userId);
    balance.bonus_coins = roundCoinsToCents(
      Math.max(0, balance.bonus_coins - expired.totalCoinsExpired),
    );
  }
  const wallet = walletBalanceSummary(balance);
  if (wallet.inArrears) throw new TurnRejected('insufficient_balance');
  const budget = await pendingExposure(db, userId);
  return { wallet, ...budget };
}

export async function freezeTurn(
  db: PoolClient,
  args: {
    input: AiChatSubmission;
    ownerUserId: string;
    requestId: string;
    runtime: LlmRuntimeSnapshot;
  },
) {
  const { input, ownerUserId, requestId, runtime } = args;
  if (
    input.maxChargeCoins !== undefined &&
    !validTurnLimit(input.maxChargeCoins)
  )
    throw new SessionBillingConflict('单轮费用上限无效，请重新设置。');
  const capabilities = input.capabilities!;
  const scope = input.memoryScope!;
  const { wallet, active } = await lockTurnBudget(db, ownerUserId);
  if (
    active >= 2 ||
    (active && wallet.availableCoins < LOW_BALANCE_CONCURRENCY_THRESHOLD_COINS)
  )
    throw new SessionBillingConflict('还有对话正在处理，请稍后再试。');
  if (
    !scope ||
    !input.messageToPersist ||
    input.userMessageId !== input.messageToPersist.id ||
    input.messageToPersist.session_id !== input.sessionId ||
    input.messageToPersist.user_id !== ownerUserId ||
    input.messageToPersist.account_id !== input.accountId
  )
    throw new Error('消息归属不一致');
  if (input.submission) {
    const claimed = await db.query(
      `INSERT INTO chat_submissions(user_id,submission_id,session_id,request_id,input_hash,accepted)
  VALUES($1,$2,$3,$4,$5,true) ON CONFLICT(user_id,submission_id) DO NOTHING`,
      [
        ownerUserId,
        input.submission.id,
        input.sessionId,
        requestId,
        input.submission.hash,
      ],
    );
    if (!claimed.rowCount)
      throw new SessionBillingConflict('这条消息已收到，请同步对话');
  }
  // Free text is never a workflow command. Only a reply linked to an
  // outstanding question carries server-verified fields into this turn.
  const rawQuestion = input.messageToPersist.content;
  delete input.questionReply;
  delete input.formChart;
  if (input.questionId) {
    const claimed = await db.query(
      `UPDATE turn_questions q SET answered_by=$2 FROM agent_requests a
  WHERE q.request_id=$1 AND q.session_id=$3 AND q.generation=$4 AND q.answered_by IS NULL
   AND (q.expires_at IS NULL OR q.expires_at>now()) AND a.request_id=q.request_id AND a.owner_user_id=$5
   AND a.state='completed' AND a.memory_scope->>'actorKey'=$6 AND a.memory_scope->>'audienceKey'=$7
   AND coalesce(a.memory_scope->>'contextAudience','')=$8
   AND coalesce(a.memory_scope->>'bindingRevision','1')=$9
   AND NOT EXISTS (SELECT 1 FROM agent_requests b WHERE b.session_id=q.session_id AND b.created_at>a.created_at)
   AND EXISTS(SELECT FROM messages m WHERE m.id=q.message_id AND m.session_id=q.session_id AND m.deleted_at IS NULL)
   RETURNING q.items,a.input->'newChartPair' AS pair`,
      [
        input.questionId,
        requestId,
        input.sessionId,
        scope.contextGeneration,
        ownerUserId,
        scope.actorKey,
        scope.audienceKey,
        scope.contextAudience ?? '',
        String(scope.bindingRevision ?? 1),
      ],
    );
    if (!claimed.rowCount)
      throw new SessionBillingConflict('这组问题已回答或已过期，请刷新对话。');
    if (
      !input.newChartPair &&
      !input.sessionBoardContexts?.some((x) => x.selectedByUser) &&
      claimed.rows[0].pair
    )
      input.newChartPair = claimed.rows[0].pair;
    const form = nativeChatQuestions(claimed.rows[0].items);
    const resolved =
      form &&
      (input.questionAnswers
        ? resolveQuestionAnswers(form, input.questionAnswers)
        : legacyBranchAnswer(form, rawQuestion));
    if (
      input.questionAnswers &&
      (!resolved || resolved.content !== rawQuestion)
    )
      throw new SessionBillingConflict('问题卡已变化，请重新确认你的选择。');
    if (
      form?.some((q) => q.field && !['numbers', 'year'].includes(q.field)) &&
      !resolved
    )
      throw new SessionBillingConflict('请使用当前问题卡填写有效参数。');
    if (form && resolved) {
      for (const [i, index] of resolved.path.entries()) {
        const field = form[index].field;
        if (!chartField(field)) continue;
        const skill = getPaipanRegistryEntry(field);
        const raw = questionChartInput(field, resolved.values[i]);
        if (
          !raw ||
          !skill ||
          !capabilities.charts.includes(field) ||
          input.newChartPair ||
          input.sessionBoardContexts?.some((b) => b.selectedByUser)
        )
          throw new SessionBillingConflict('表单不可用，请重新选择排盘方式。');
        try {
          const keys = skill.parameters?.properties ?? {};
          if (
            Object.keys(raw).some(
              (k) =>
                !Object.hasOwn(keys, k) &&
                !(
                  k === 'coinTosses' &&
                  ['iching-paipan', 'jingzhan-paipan'].includes(field)
                ),
            )
          )
            throw new Error('unknown field');
          const normalized = normalizeChartParameters({
            skill,
            input: applyChartClock(field, raw, new Date()),
          });
          input.formChart = { skill: field, input: normalized };
        } catch {
          throw new SessionBillingConflict(
            '排盘参数无效，请检查日期、时间和起盘方式。',
          );
        }
      }
      input.messageToPersist.metadata = {
        ...(input.messageToPersist.metadata as object),
        question_path: resolved.path,
      };
      input.questionReply = resolved.path.map((n, i) => ({
        title: form[n].title,
        ...(form[n].field ? { field: form[n].field } : {}),
        answer: resolved.values[i],
      }));
      // Keep assistant-authored headings separate from user-authored values.
      // History projects only the fields the user actually answered.
      input.userMessage = resolved.values.join('\n');
    }
  }
  if (
    input.memoryAction &&
    (input.questionId ||
      input.skipMemory ||
      input.inputKind !== 'normal' ||
      !scope.ownerAudience ||
      (input.memoryAction !== 'soul' && !scope.chatEditingEnabled))
  )
    throw new SessionBillingConflict(
      '本轮无法修改长期记忆，请检查记忆设置和操作授权。',
    );
  const bound =
    input.inputKind === 'user_pasted_board' ||
    input.sessionBoardContexts?.some((b) => b.selectedByUser);
  if (
    (bound && input.chartMode === 'new') ||
    ((input.formChart || input.newChartPair) && input.chartMode === 'read')
  )
    throw new SessionBillingConflict('本轮排盘操作冲突。');
  if (bound) input.chartMode = 'read';
  if (input.formChart || input.newChartPair) input.chartMode = 'new';
  if (input.chartMode === 'new') input.sessionBoardContexts = [];
  if (input.newChartPair) {
    if (
      input.inputKind !== 'normal' ||
      input.sessionBoardContexts?.some((x) => x.selectedByUser) ||
      input.newChartPair.length !== 2 ||
      input.newChartPair.some((skill) => !capabilities.charts.includes(skill))
    )
      throw new SessionBillingConflict('双盘中的排盘方式不可用，请重新选择。');
    // A new pair never silently inherits a previous current chart.
    input.sessionBoardContexts = [];
  }
  const selectedIds = input.sessionBoardContexts
    ?.filter((x) => x.selectedByUser)
    .map((x) => x.sourceMessageId);
  const release = (
    await db.query<{ id: string }>(
      'SELECT id FROM site_releases WHERE state_key=$1',
      [liveReleaseKey(capabilities, runtime.poolRevision)],
    )
  ).rows[0]?.id;
  const manifest = {
    release,
    template: 12,
    profile: capabilities.profile.revision,
    skills: capabilities.skills,
    charts: capabilities.charts.slice().sort(),
    modelRevision: runtime.poolRevision,
    modelIds: runtime.poolNodes?.map((n) => [n.modelConfigId, n.revision]),
    inputRate: runtime.inputTokenPricePerMillionCoins,
    outputRate: runtime.outputTokenPricePerMillionCoins,
  };
  const publication = createHash('sha256')
    .update(JSON.stringify(manifest))
    .digest('hex');
  await db.query(
    'INSERT INTO agent_publications(id,profile_revision,manifest) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [publication, manifest.profile, manifest],
  );
  let board = input.sessionBoardContexts?.find((x) => x.isCurrent);
  // Continue the active board by identity, not by sorting the conversation
  // again. Scope is checked here and the referenced board must still be among
  // the authorized messages. A newly pasted or manually created chart wins.
  const previous =
    board && input.inputKind === 'normal'
      ? (
          await db.query<{
            id: string | null;
            origin: string | null;
            started: Date;
            skills: string[];
          }>(
            `SELECT coalesce(
          (SELECT c.result_id FROM conversation_actions c WHERE c.request_id=a.request_id AND c.kind='chart'
           AND c.result_id=$8 LIMIT 1), a.decision->>'board') id,
          a.decision->>'boardOrigin' AS origin, a.created_at AS started,
          ARRAY(SELECT DISTINCT s.skill_id FROM agent_skill_reads s WHERE s.request_id=a.request_id) skills
         FROM (SELECT * FROM agent_requests
          WHERE session_id=$1 AND owner_user_id=$2 AND state='completed' AND outcome='success'
          ORDER BY created_at DESC,request_id DESC LIMIT 1) a
         WHERE a.memory_scope->>'actorKey'=$3 AND a.memory_scope->>'contextGeneration'=$4
           AND a.memory_scope->>'audienceKey'=$5 AND coalesce(a.memory_scope->>'contextAudience','')=$6
           AND coalesce(a.memory_scope->>'bindingRevision','1')=$7`,
            [
              input.sessionId,
              ownerUserId,
              scope.actorKey,
              String(scope.contextGeneration),
              scope.audienceKey,
              scope.contextAudience ?? '',
              String(scope.bindingRevision ?? 1),
              board.sourceMessageId,
            ],
          )
        ).rows[0]
      : undefined;
  let continued = false;
  if (
    board &&
    !board.selectedByUser &&
    previous?.id &&
    ['selected', 'continued', 'created'].includes(previous.origin ?? '') &&
    (board.sourceMessageId === previous.id ||
      (board.createdAt &&
        Date.parse(board.createdAt) <= previous.started.getTime()))
  ) {
    const prior = input.sessionBoardContexts?.find(
      (b) => b.sourceMessageId === previous.id,
    );
    if (prior) {
      continued = true;
      if (prior !== board) {
        board = { ...prior, isCurrent: true };
        input.sessionBoardContexts = [
          board,
          ...(input.sessionBoardContexts ?? [])
            .filter((b) => b !== prior)
            .map((b) => ({ ...b, isCurrent: false })),
        ];
      }
    }
  }
  // A prior read is context, never an instruction or a new grant. The
  // complete, versioned catalogue is available even without a current board.
  input.capabilities = {
    ...capabilities,
    suggestedSkillIds:
      previous?.id && previous.id === board?.sourceMessageId
        ? capabilities.skills
            .filter((s) => previous?.skills.includes(s.id))
            .map((s) => s.id)
        : [],
  };
  input.history = [];
  input.piSessionBase = undefined;
  input.personaPrompt = undefined;
  input.messageToPersist.metadata = {
    ...(input.messageToPersist.metadata as object),
    request_id: requestId,
    submission_id: input.submission?.id,
    ...(input.skipMemory ? { skip_memory: true } : {}),
    ...(input.questionId ? { answer_to: input.questionId } : {}),
  };
  return {
    publication,
    release,
    // Decide from the authorized request shape, never by guessing intent from prose.
    workClass:
      board ||
      input.formChart ||
      input.newChartPair ||
      input.chartMode === 'new' ||
      input.inputKind === 'user_pasted_board' ||
      input.userMessage.length > 1200
        ? 'complex'
        : 'ordinary',
    maxChargeCoins: input.maxChargeCoins,
    chartMode: input.chartMode,
    memoryAction: input.memoryAction,
    answered: Boolean(input.questionId),
    profile: manifest.profile,
    ...(selectedIds?.length === 2 ? { boards: selectedIds } : {}),
    chart: board?.skill,
    board: board?.sourceMessageId,
    boardOrigin: board
      ? board.selectedByUser
        ? 'selected'
        : continued
          ? 'continued'
          : 'current'
      : undefined,
    matched: [],
    reason: 'agent',
    modelRevision: runtime.poolRevision,
  };
}

export async function enqueueTurn(
  db: PoolClient,
  requestId: string,
  owner: string,
  decision: unknown,
) {
  await db.query(
    `UPDATE agent_requests SET engine='shared',lease_until=NULL,decision=$2
   WHERE request_id=$1 AND state='queued'`,
    [requestId, decision],
  );
  await db.query(
    'INSERT INTO turn_commitments(request_id,user_id,held) VALUES($1,$2,0)',
    [requestId, owner],
  );
  await db.query('SELECT pg_notify($1,$2)', [QUEUE_CHANNEL, requestId]);
}

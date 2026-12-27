import { chartToolInput } from './chart-input.js';
import { createHash } from 'node:crypto';
import type {
  PaipanIpcRequest,
  PaipanResult,
} from '@fateclaw/contracts/agent/paipan';
import type { SkillContextEntryDto } from '@fateclaw/contracts/chat';
import type { SessionBoardContext } from '@fateclaw/contracts/agent';

import { withActiveConversationRequest } from '#infrastructure/repositories/conversation-tool-repository';
import { storeMessage } from '#infrastructure/repositories/chat-repository';
import { applyClientProfilePrefill } from './client-profile-service.js';
import {
  executeDirectPaipan,
  listDirectPaipanCatalog,
} from './paipan-runtime.js';
import { WEB_CHAT_ASSISTANT_NAME } from './web-chat-runtime.js';

function canonicalInput(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalInput);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonicalInput(item)]),
    );
  }
  return value;
}

function asBoard(
  id: string,
  timestamp: string,
  entry: SkillContextEntryDto,
): SessionBoardContext {
  return {
    sourceMessageId: id,
    source: 'official_paipan',
    skill: entry.skill,
    artifactTitle: entry.artifactTitle,
    promptText: entry.output,
    artifactData: entry.artifactData,
    createdAt: timestamp,
    isCurrent: true,
  };
}

export async function executeConversationPaipan(
  accountId: string,
  request: PaipanIpcRequest,
): Promise<PaipanResult> {
  return withActiveConversationRequest(
    {
      accountId,
      requestId: request.requestId,
      executionId: request.executionId,
    },
    async (owner, db) => {
      const operation = request.operation;
      if (operation.mode === 'catalog') {
        const catalog = (
          await listDirectPaipanCatalog(owner.userId, db)
        ).filter((item) => !owner.charts || owner.charts.includes(item.skill));
        return {
          ok: true,
          mode: 'catalog',
          catalog: operation.skill
            ? catalog.filter((item) => item.skill === operation.skill)
            : catalog,
        };
      }

      let proposed = operation.input;
      let pair: string[] | undefined;
      const controlled =
        operation.skill === 'iching-paipan' ||
        operation.skill === 'qimen-paipan';
      if (owner.shared || controlled) {
        // withActiveConversationRequest holds the request row lock through
        // computation, action and message commit. A retry cannot fork the turn.
        const {
          rows: [grant],
        } = await db.query(
          owner.shared
            ? `SELECT created_at, input->>'inputKind'='user_pasted_board'
          OR input->>'chartMode'='read' OR input->'sessionBoardContexts' @> '[{"selectedByUser":true}]'::jsonb AS read_only,
          decision->>'boardOrigin'='created' AS created, decision->>'chart' AS chart, input->'newChartPair' AS pair,input->'formChart' AS form
          FROM agent_requests WHERE request_id=$1 AND execution_id=$2`
            : 'SELECT created_at FROM agent_requests WHERE request_id=$1 AND execution_id=$2',
          [request.requestId, request.executionId],
        );
        pair = grant?.pair ?? undefined;
        if (
          !grant ||
          grant.read_only ||
          (grant.form && grant.form.skill !== operation.skill) ||
          (pair
            ? !pair.includes(operation.skill)
            : grant.created && grant.chart !== operation.skill)
        )
          return {
            ok: false,
            code: 'PAIPAN.CALL_CONFLICT',
            error: '已有指定或已保存的盘面，请读取原盘。',
          };
        proposed = grant.form
          ? grant.form.input
          : chartToolInput(operation.skill, operation.input, grant.created_at);
      }
      if (owner.charts && !owner.charts.includes(operation.skill))
        return {
          ok: false,
          code: 'PAIPAN.SKILL_NOT_ENABLED',
          error: '此排盘本轮未启用',
        };
      const inputHash = createHash('sha256')
        .update(JSON.stringify([operation.skill, canonicalInput(proposed)]))
        .digest('hex');
      // Under the request lock, each requested system has one slot per
      // occurrence. Identical calls replay the original receipt.
      const sameSystem = pair?.length === 2 && pair[0] === pair[1];
      if (pair) {
        const { rows } = await db.query<{ fingerprint: string }>(
          "SELECT fingerprint FROM conversation_actions WHERE request_id=$1 AND kind='chart'",
          [request.requestId],
        );
        if (rows.length >= 2 && !rows.some((x) => x.fingerprint === inputHash))
          return {
            ok: false,
            code: 'PAIPAN.CALL_CONFLICT',
            error: '本轮两张盘面均已保存。',
          };
      }
      const messageId = `paipan-tool-${createHash('sha256')
        .update(
          JSON.stringify([
            accountId,
            request.requestId,
            controlled || owner.shared
              ? { skill: operation.skill, ...(sameSystem ? { inputHash } : {}) }
              : operation.toolCallId,
          ]),
        )
        .digest('hex')}`;
      const existing = await db.query<{
        tool_context: string;
        timestamp: Date;
        metadata: { paipan_input_hash?: string };
      }>(
        'SELECT tool_context, timestamp, metadata FROM messages WHERE id=$1 AND account_id=$2 AND session_id=$3',
        [messageId, accountId, owner.sessionId],
      );
      if (existing.rows[0]) {
        const stored = existing.rows[0];
        if (stored.metadata.paipan_input_hash !== inputHash) {
          return {
            ok: false,
            code: 'PAIPAN.CALL_CONFLICT',
            error: '同一次起盘调用的参数发生变化，请重新发起请求',
          };
        }
        const [entry] = JSON.parse(
          stored.tool_context,
        ) as SkillContextEntryDto[];
        return {
          ok: true,
          mode: 'create',
          sessionId: owner.sessionId,
          board: asBoard(
            messageId,
            new Date(stored.timestamp).toISOString(),
            entry,
          ),
        };
      }

      const input = owner.clientId
        ? await applyClientProfilePrefill(
            owner.userId,
            owner.clientId,
            proposed,
            db,
          )
        : proposed;
      const { skillContextEntry } = await executeDirectPaipan({
        accountId,
        userId: owner.userId,
        skillDir: operation.skill,
        input,
        db,
      });
      const timestamp = new Date().toISOString();
      await storeMessage(
        {
          id: messageId,
          account_id: accountId,
          user_id: owner.userId,
          sender: accountId,
          sender_name: WEB_CHAT_ASSISTANT_NAME,
          content: `已生成${skillContextEntry.artifactTitle || operation.skill}。`,
          timestamp,
          is_from_me: true,
          is_bot_message: true,
          session_id: owner.sessionId,
          tool_context: JSON.stringify([skillContextEntry]),
          metadata: {
            kind: 'board_result',
            workflow: 'conversation_paipan',
            board_skill: operation.skill,
            request_id: request.requestId,
            tool_call_id: operation.toolCallId,
            paipan_input_hash: inputHash,
          },
        },
        db,
      );
      if (owner.shared) {
        await db.query(
          `INSERT INTO conversation_actions(request_id,action_id,kind,fingerprint,result_id)
        VALUES($1,$2,'chart',$3,$4)`,
          [
            request.requestId,
            'chart:' + operation.skill + (sameSystem ? ':' + inputHash : ''),
            inputHash,
            messageId,
          ],
        );
        // Record the result in the same transaction as the action. Even
        // when a retry sees the same six lines this is a distinct board id.
        await db.query(
          `UPDATE agent_requests
           SET decision = decision || jsonb_build_object('board',$2::text,'chart',$3::text,'boardOrigin','created','boards',
              (SELECT jsonb_agg(result_id ORDER BY created_at,action_id) FROM conversation_actions WHERE request_id=$1 AND kind='chart'))
           WHERE request_id=$1`,
          [request.requestId, messageId, operation.skill],
        );
      }
      await db.query('UPDATE chat_sessions SET updated_at=now() WHERE id=$1', [
        owner.sessionId,
      ]);
      return {
        ok: true,
        mode: 'create',
        sessionId: owner.sessionId,
        board: asBoard(messageId, timestamp, skillContextEntry),
      };
    },
  );
}

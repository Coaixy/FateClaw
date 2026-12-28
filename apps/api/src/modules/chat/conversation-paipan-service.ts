import {
  saveChartVersion,
  findChartVersion,
} from '#infrastructure/repositories/chart-repository';
import { randomUUID } from 'node:crypto';
import { chartToolInput } from './chart-input.js';
import { createHash } from 'node:crypto';
import type {
  PaipanCommand,
  PaipanResult,
} from '@fateclaw/contracts/agent/paipan';
import type { SkillContextEntryDto } from '@fateclaw/contracts/chat';
import type { SessionBoardContext } from '@fateclaw/contracts/agent';

import { withActiveConversationRequest } from '#infrastructure/repositories/conversation-tool-repository';
import { storeMessage } from '#infrastructure/repositories/chat-repository';
import {
  executeDirectPaipan,
  listDirectPaipanCatalog,
} from './paipan-runtime.js';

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
    versionId: id,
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
  request: PaipanCommand,
): Promise<PaipanResult> {
  return withActiveConversationRequest(request, async (owner, db) => {
    const operation = request.operation;
    if (operation.mode === 'catalog') {
      const catalog = (await listDirectPaipanCatalog(db)).filter((item) =>
        owner.charts.includes(item.skill),
      );
      return {
        ok: true,
        mode: 'catalog',
        catalog: operation.skill
          ? catalog.filter((item) => item.skill === operation.skill)
          : catalog,
      };
    }

    const {
      rows: [grant],
    } = await db.query(
      `SELECT created_at, input->>'inputKind'='user_pasted_board'
          OR input->>'chartMode'='read' AS read_only,
          decision->>'boardOrigin'='created' AS created, decision->>'chart' AS chart, input->'newChartPair' AS pair,input->'formChart' AS form
          FROM turns WHERE request_id=$1 AND execution_id=$2`,
      [request.requestId, request.executionId],
    );
    const pair: string[] | undefined = grant?.pair;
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
    const proposed: Record<string, unknown> = grant.form
      ? grant.form.input
      : chartToolInput(operation.skill, operation.input, grant.created_at);
    if (!owner.charts.includes(operation.skill))
      return {
        ok: false,
        code: 'PAIPAN.SKILL_NOT_ENABLED',
        error: '此排盘本轮未启用',
      };
    const inputHash = createHash('sha256')
      .update(JSON.stringify([operation.skill, canonicalInput(proposed)]))
      .digest('hex');
    const sameSystem = pair?.length === 2 && pair[0] === pair[1];
    if (pair) {
      const { rows } = await db.query<{ fingerprint: string }>(
        "SELECT fingerprint FROM turn_actions WHERE request_id=$1 AND kind='chart'",
        [request.requestId],
      );
      if (rows.length >= 2 && !rows.some((x) => x.fingerprint === inputHash))
        return {
          ok: false,
          code: 'PAIPAN.CALL_CONFLICT',
          error: '本轮两张盘面均已保存。',
        };
    }
    const actionId =
      'chart:' + operation.skill + (sameSystem ? ':' + inputHash : '');
    const {
      rows: [existing],
    } = await db.query(
      'SELECT fingerprint,result_id FROM turn_actions WHERE request_id=$1 AND action_id=$2',
      [request.requestId, actionId],
    );
    if (existing) {
      if (existing.fingerprint !== inputHash)
        return {
          ok: false,
          code: 'PAIPAN.CALL_CONFLICT',
          error: '同一次起盘调用的参数发生变化，请重新发起请求',
        };
      const version = await findChartVersion(
        owner.userId,
        existing.result_id,
        owner.sessionId,
        db,
      );
      if (!version) throw new Error('原盘不可用');
      return {
        ok: true,
        mode: 'create',
        sessionId: owner.sessionId,
        board: asBoard(
          version.version_id,
          version.created_at.toISOString(),
          version.entry,
        ),
      };
    }
    const { skillContextEntry } = await executeDirectPaipan({
      skillDir: operation.skill,
      input: proposed,
      db,
    });
    const { version_id: versionId } = await saveChartVersion(db, {
      userId: owner.userId,
      entry: skillContextEntry,
      source: 'agent',
      temporarySessionId: owner.temporary ? owner.sessionId : undefined,
    });
    const version = await findChartVersion(
      owner.userId,
      versionId,
      owner.sessionId,
      db,
    );
    if (!version) throw new Error('新盘不可用');
    const timestamp = version.created_at.toISOString();
    await storeMessage(
      {
        id: 'paipan-tool-' + randomUUID(),
        role: 'assistant',
        chart_version_id: versionId,
        user_id: owner.userId,
        content: `已生成${skillContextEntry.artifactTitle || operation.skill}。`,
        timestamp,
        session_id: owner.sessionId,
        metadata: {
          kind: 'board_result',
          workflow: 'conversation_paipan',
          board_skill: operation.skill,
          request_id: request.requestId,
          tool_call_id: operation.toolCallId,
        },
      },
      db,
    );
    {
      await db.query(
        `INSERT INTO turn_charts(request_id,user_id,version_id,position,origin)
          SELECT $1,$2,$3,coalesce(max(position),0)+1,'created' FROM turn_charts WHERE request_id=$1`,
        [request.requestId, owner.userId, versionId],
      );
      await db.query(
        `INSERT INTO turn_actions(request_id,action_id,kind,fingerprint,result_id)
        VALUES($1,$2,'chart',$3,$4)`,
        [request.requestId, actionId, inputHash, versionId],
      );
      await db.query(
        `UPDATE turns
           SET decision = decision || jsonb_build_object('board',$2::text,'chart',$3::text,'boardOrigin','created','boards',
              (SELECT jsonb_agg(result_id ORDER BY created_at,action_id) FROM turn_actions WHERE request_id=$1 AND kind='chart'))
           WHERE request_id=$1`,
        [request.requestId, versionId, operation.skill],
      );
    }
    await db.query('UPDATE chat_sessions SET updated_at=now() WHERE id=$1', [
      owner.sessionId,
    ]);
    return {
      ok: true,
      mode: 'create',
      sessionId: owner.sessionId,
      board: asBoard(versionId, timestamp, version.entry),
    };
  });
}

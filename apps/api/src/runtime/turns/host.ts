import { databaseModelPoolHealth } from './model-health.js';
import { turnSoul } from './soul.js';
import { modelReason } from './failures.js';
import { hasToolMarkup } from '@fateclaw/contracts/chat';
import { cacheTurnText } from './snapshot.js';
import { createHash } from 'node:crypto';
import type { TurnHost } from '@fateclaw/contracts/agent';
import { isMemoryCommand } from '@fateclaw/contracts/agent/memory';
import { isPaipanCommand } from '@fateclaw/contracts/agent/paipan';
import { isVisualizationCommand } from '@fateclaw/contracts/agent/visualization';
import { getDbPool } from '#infrastructure/db-pool';
import { logger } from '#infrastructure/logger';
import { executeConversationPaipan } from '#modules/chat/conversation-paipan-service';
import { executeConversationVisualization } from '#modules/chat/conversation-visualization-service';
import { DirectPaipanError } from '#modules/chat/paipan-runtime';
import { executeMemoryOperation } from '#modules/memory/service';
import { MemoryError } from '#modules/memory/domain';
import { publishAiChatStreamEvent } from '#runtime/ai-chat-stream';
import { beginAttempt, finishAttempt, TurnRejected } from './gateway.js';
import type { SharedTurn, FailureReason } from './queue.js';

export function actionKey(input: object) {
  const canonical = JSON.stringify(input, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : value,
  );
  return createHash('sha256').update(canonical).digest('hex');
}
export function createHost(row: SharedTurn, controller: AbortController) {
  const {
    session_id: sessionId,
    request_id: requestId,
    execution_id: executionId,
    execution_epoch: epoch,
  } = row;
  const command = <T>(operation: T) => ({
    requestId,
    executionId,
    epoch,
    operation,
  });
  const { signal } = controller;
  const start = Date.now();
  let sequence = 0,
    step = 0,
    lastSnapshot = 0;
  const metrics: Record<string, number> = {};
  let rejection: FailureReason | undefined;
  let tail = Promise.resolve();
  const seen = new Set<string>();
  const destinations = new Map<string, { model: string; provider: string }>();
  let answeredBy: { model: string; provider: string } | undefined;
  const host: TurnHost = {
    health: databaseModelPoolHealth,
    soul: turnSoul(row),
    async readReference(ref, path, term) {
      signal.throwIfAborted();
      const { rows } = await getDbPool().query<{ path: string; body: string }>(
        `
 WITH allowed AS (
 SELECT rev.files FROM turns a
 JOIN site_skills s ON s.id=$4 AND s.generation=$5::uuid AND s.trashed_at IS NULL
 JOIN skill_revisions rev ON rev.skill_id=s.id AND rev.id=$6 AND rev.checksum=$7
 WHERE a.request_id=$1 AND a.execution_id=$2 AND a.execution_epoch=$3
 AND a.state='running' AND a.lease_until>clock_timestamp() AND a.cancel_requested_at IS NULL AND a.deadline_at>clock_timestamp()
 AND a.input->'capabilities'->'skills' @> jsonb_build_array(jsonb_build_object('id',$4::text,'revision',$6::text,'generation',$5::uuid,'checksum',$7::text))

 ), hits AS (
 SELECT f->>'path' path, CASE WHEN $9::text IS NULL THEN f->>'content'
 ELSE substring(f->>'content' FROM greatest(1,strpos(lower(f->>'content'),lower($9))-65) FOR 240) END body
 FROM allowed CROSS JOIN LATERAL jsonb_array_elements(files) f
 WHERE lower(f->>'path') LIKE '%.md' AND (
 ($9::text IS NULL AND f->>'path'=$8) OR ($9::text IS NOT NULL AND strpos(lower(f->>'content'),lower($9))>0))
 ORDER BY 1 LIMIT 12
 ), seen AS (
 INSERT INTO skill_reads(request_id,skill_id,revision_id,name,path,operation)
 SELECT $1,$4,$6,$10,path,CASE WHEN $9::text IS NULL THEN 'read' ELSE 'grep' END FROM hits ON CONFLICT DO NOTHING
 )
 SELECT path,body FROM hits`,
        [
          requestId,
          executionId,
          epoch,
          ref.id,
          ref.generation,
          ref.revision,
          ref.checksum,
          path,
          term ?? null,
          ref.name,
        ],
      );
      signal.throwIfAborted();
      return rows;
    },
    onPoolBusy() {
      rejection = 'model_busy';
    },
    onContextOverflow() {
      rejection = 'context_limit';
    },
    async skillDocuments() {
      signal.throwIfAborted();
      const { rows } = await getDbPool().query(
        `SELECT s.id, r.files
         FROM turns a
         CROSS JOIN LATERAL jsonb_to_recordset(a.input->'capabilities'->'skills')
           AS ref(id text, revision text, checksum text, generation uuid)
         JOIN site_skills s ON s.id=ref.id AND s.generation=ref.generation AND s.trashed_at IS NULL
         JOIN skill_revisions r ON r.skill_id=s.id AND r.id=ref.revision AND r.checksum=ref.checksum
         WHERE a.request_id=$1 AND a.execution_id=$2 AND a.execution_epoch=$3
           AND a.state='running' AND a.cancel_requested_at IS NULL
           AND a.lease_until>clock_timestamp() AND a.deadline_at>clock_timestamp()`,
        [requestId, executionId, epoch],
      );
      signal.throwIfAborted();
      return rows;
    },
    signal,
    publish(event) {
      if (signal.aborted) return;
      if (
        (event.type === 'assistant_delta' &&
          (hasToolMarkup(event.delta) || hasToolMarkup(event.snapshot))) ||
        (event.type === 'assistant_message' && hasToolMarkup(event.text))
      )
        return;
      const seq = ++sequence;
      if (event.type === 'assistant_delta')
        metrics.firstAnswerMs ??= Date.now() - row.created_at.getTime();
      const value = {
        ...event,
        sessionId,
        requestId,
        timestamp: event.timestamp ?? new Date().toISOString(),
        epoch,
        sequence: seq,
        eventId: requestId + ':' + epoch + ':' + seq,
      };
      if (
        value.type === 'assistant_delta' &&
        Date.now() - lastSnapshot >= 350
      ) {
        lastSnapshot = Date.now();
        void cacheTurnText(value).catch(() => {
          metrics.lostSnapshots = (metrics.lostSnapshots ?? 0) + 1;
        });
      }
      void publishAiChatStreamEvent({ sessionId, event: value }).catch(() => {
        metrics.lostNotifications = (metrics.lostNotifications ?? 0) + 1;
      });
    },
    progress(event) {
      if (signal.aborted || !event.metadata?.tool_name) return;
      const n = ++step;
      const { tool_name, tool_call_id, tool_status } = event.metadata;
      const stepSequence = sequence;
      tail = tail
        .then(async () => {
          await getDbPool().query(
            `INSERT INTO turn_steps(request_id,execution_epoch,step_no,event)
       SELECT request_id,execution_epoch,$4,$5 FROM turns
       WHERE request_id=$1 AND execution_id=$2 AND execution_epoch=$3 AND state='running'
       AND cancel_requested_at IS NULL AND lease_until>clock_timestamp() ON CONFLICT DO NOTHING`,
            [
              requestId,
              executionId,
              epoch,
              n,
              {
                tool_name,
                tool_call_id,
                tool_status,
                at: event.timestamp,
                sequence: stepSequence,
              },
            ],
          );
        })
        .catch(() => {
          metrics.lostSteps = (metrics.lostSteps ?? 0) + 1;
        });
    },
    async beforeModel(data) {
      signal.throwIfAborted();
      let approved;
      try {
        approved = await beginAttempt(row, data);
        if (approved === 'busy') return 'busy';
      } catch (error) {
        rejection =
          error instanceof TurnRejected ? error.reason : 'unavailable';
        if (!(error instanceof TurnRejected))
          logger.warn(
            { requestId, code: (error as { code?: string }).code },
            '未能登记本轮模型请求',
          );
        controller.abort();
        throw error;
      }
      destinations.set(data.attemptId, {
        model: data.node.model,
        provider: data.node.piApi,
      });
      metrics.contextEstimate = data.estimatedInput;
      metrics.reserveInput = data.reserveInput ?? data.estimatedInput;
      metrics.prepareMs ??= Date.now() - start;
      return approved;
    },
    async afterModel(data) {
      if (data.firstContentMs !== undefined)
        metrics.firstContentMs ??= data.firstContentMs;
      if (data.outcome === 'success') {
        answeredBy = destinations.get(data.attemptId);
        if (rejection !== 'invalid_chart') rejection = undefined;
      } else if (data.outcome === 'failure' && data.failureCode) {
        rejection = modelReason(data.failureCode);
      }
      destinations.delete(data.attemptId);
      await finishAttempt(row, data);
    },
    async paipan(operation) {
      signal.throwIfAborted();
      const request = command(operation);
      if (!isPaipanCommand(request))
        return { ok: false, code: 'PAIPAN.INVALID', error: '请检查排盘参数' };
      try {
        const result = await executeConversationPaipan(request);
        if (
          result.ok &&
          result.mode === 'create' &&
          !seen.has(result.board.versionId)
        ) {
          seen.add(result.board.versionId);
          host.publish({
            type: 'message',
            timestamp: result.board.createdAt,
            text: '已生成' + (result.board.artifactTitle || '盘面') + '。',
            metadata: {
              kind: 'board_result',
              workflow: 'conversation_paipan',
              request_id: requestId,
              board_skill: result.board.skill,
            },
          });
        }
        if (!result.ok && operation.mode === 'create')
          rejection = 'invalid_chart';
        return result;
      } catch (error) {
        if (error instanceof DirectPaipanError) {
          rejection = 'invalid_chart';
          return { ok: false, code: error.code, error: error.message };
        }
        return {
          ok: false,
          code: 'PAIPAN.UNAVAILABLE',
          error: '未能完成排盘，请稍后重试。',
        };
      }
    },
    async visualization(operation) {
      signal.throwIfAborted();
      const { toolCallId: _, ...body } = operation;
      const request = command({ ...body, toolCallId: actionKey(body) });
      if (!isVisualizationCommand(request))
        return {
          ok: false,
          code: 'VISUALIZATION.INVALID_SPEC',
          error: '请检查图形内容',
        };
      try {
        const result = await executeConversationVisualization(request);
        if (result.ok && !seen.has(result.artifact.id)) {
          seen.add(result.artifact.id);
          host.publish({
            type: 'message',
            timestamp: result.createdAt,
            text: result.artifact.summary,
            metadata: { kind: 'visualization_result', request_id: requestId },
          });
        }
        return result;
      } catch {
        return {
          ok: false,
          code: 'VISUALIZATION.UNAVAILABLE',
          error: '图形服务暂时不可用，请用文字继续回答。',
        };
      }
    },
    async memory(operation) {
      signal.throwIfAborted();
      if ('toolCallId' in operation) {
        const { toolCallId: _, ...body } = operation;
        operation = { ...operation, toolCallId: actionKey(body) };
      }
      const request = command(operation);
      if (!isMemoryCommand(request))
        return {
          ok: false,
          code: 'MEMORY.INVALID',
          error: '无法执行该记忆操作',
        };
      try {
        return await executeMemoryOperation(request);
      } catch (error) {
        if (error instanceof MemoryError)
          return { ok: false, code: error.code, error: error.message };
        return {
          ok: false,
          code: 'MEMORY.UNAVAILABLE',
          error: '记忆暂不可用，请不要声称已保存或读取。',
        };
      }
    },
  };
  return {
    host,
    metrics,
    flush: () => tail,
    reason: () => rejection,
    answeredBy: () => answeredBy,
  };
}

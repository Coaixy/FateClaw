import { getDbPool } from '#infrastructure/db-pool';
import { randomUUID } from 'node:crypto';
import type {
  PaipanCommitRequestDto,
  SavedChartDto,
} from '@fateclaw/contracts/chat';
import type { DirectPaipanPreviewRecord } from '#modules/chat/paipan-service';
import { DirectPaipanError } from '#modules/chat/paipan-errors';
import { transaction } from '#infrastructure/transaction';
import {
  createChatSession,
  getChatSession,
  getSessionMessageById,
  storeMessage,
  touchChatSession,
} from './chat-repository.js';
import { saveChartVersion } from './chart-repository.js';

function reject(message: string, code = 409): never {
  throw new DirectPaipanError('PAIPAN.PARAM_INVALID', message, code);
}
export async function hasPreviewClaim(id: string) {
  const { rowCount } = await getDbPool().query(
    'SELECT 1 FROM chart_saves WHERE preview_id=$1',
    [id],
  );
  return !!rowCount;
}

export async function commitChartPreview(
  userId: string,
  request: PaipanCommitRequestDto,
  preview: DirectPaipanPreviewRecord | null,
) {
  const destination =
    request.target === 'current_session'
      ? 'session:' + request.sessionId
      : request.target;
  return transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      'preview:' + request.previewId,
    ]);
    const {
      rows: [existing],
    } = await db.query(
      `SELECT s.*,v.chart_id,v.generation FROM chart_saves s
    LEFT JOIN chart_versions v ON v.id=s.version_id WHERE s.preview_id=$1`,
      [request.previewId],
    );
    let sessionId: string | undefined,
      questionId: string,
      answerId: string,
      saved: SavedChartDto;
    if (existing) {
      if (!existing.version_id || !existing.user_id) return;
      if (existing.user_id !== userId) reject('无权提交该预览结果', 403);
      if (existing.destination !== destination)
        reject('此预览已经保存到其他位置。');
      saved = {
        version_id: existing.version_id,
        chart_id: existing.chart_id,
        generation: existing.generation,
      };
      if (request.target === 'library') return { saved };
      if (!existing.session_id) return;
      sessionId = existing.session_id;
      questionId = existing.request_message_id;
      answerId = existing.result_message_id;
    } else {
      if (!preview || !(Date.parse(preview.expiresAt) > Date.now())) return;
      if (preview.userId !== null && preview.userId !== userId)
        reject('无权提交该预览结果', 403);
      let temporarySessionId: string | undefined;
      if (request.target === 'current_session') {
        sessionId = request.sessionId;
        const {
          rows: [session],
        } = await db.query(
          'SELECT user_id,temporary FROM chat_sessions WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',
          [sessionId],
        );
        if (!session) reject('会话不存在', 404);
        if (session.user_id !== userId) reject('无权访问该会话', 403);
        if (
          (
            await db.query(
              "SELECT 1 FROM turns WHERE session_id=$1 AND state<>'completed'",
              [sessionId],
            )
          ).rowCount
        )
          reject('请等当前回复结束后再添加盘面。');
        if (session.temporary) temporarySessionId = sessionId;
      } else if (request.target === 'new_session_from_preview') {
        sessionId = 'session-' + randomUUID();
        await createChatSession(
          { id: sessionId, userId, title: preview.sessionTitle },
          db,
        );
      }
      const entry = preview.skillContextEntry;
      saved = await saveChartVersion(db, {
        userId,
        source: 'manual',
        entry,
        temporarySessionId,
      });
      questionId = 'paipan-req-' + randomUUID();
      answerId = 'paipan-res-' + randomUUID();
      if (sessionId) {
        const common = {
          session_id: sessionId,
          user_id: userId,
          timestamp: new Date().toISOString(),
        };
        const meta = { board_skill: entry.skill, workflow: 'direct_paipan' };
        await storeMessage(
          {
            ...common,
            role: 'user',
            id: questionId,
            content: preview.requestSummary,
            metadata: { ...meta, kind: 'board_request' },
          },
          db,
        );
        await storeMessage(
          {
            ...common,
            role: 'assistant',
            id: answerId,
            content: '已生成' + (entry.artifactTitle || entry.skill) + '。',
            chart_version_id: saved.version_id,
            metadata: { ...meta, kind: 'board_result' },
          },
          db,
        );
        await touchChatSession(sessionId, db);
      }
      await db.query(
        `INSERT INTO chart_saves(preview_id,user_id,version_id,destination,session_id,request_message_id,result_message_id)
       VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [
          request.previewId,
          userId,
          saved.version_id,
          destination,
          sessionId ?? null,
          sessionId ? questionId : null,
          sessionId ? answerId : null,
        ],
      );
    }
    if (!sessionId) return { saved };
    const session = await getChatSession(sessionId, db);
    if (!session || session.user_id !== userId) return;
    const requestMessage = await getSessionMessageById(
      userId,
      sessionId,
      questionId,
      db,
    );
    const resultMessage = await getSessionMessageById(
      userId,
      sessionId,
      answerId,
      db,
    );
    if (!requestMessage || !resultMessage) return;
    return { saved, session, requestMessage, resultMessage };
  });
}

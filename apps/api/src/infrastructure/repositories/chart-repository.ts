import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  boardIdentity,
  type SkillContextEntryDto,
  type SavedChartDto,
  type SessionBoardSummaryDto,
} from '@fateclaw/contracts/chat';
import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';
import { validStoredReceipt } from '#modules/chat/chart-receipt';
import { DirectPaipanError } from '#modules/chat/paipan-errors';
import { buildBoardContextFromEntry } from '#modules/chat/active-board-context';

export interface ChartVersion extends SavedChartDto {
  created_at: Date;
  entry: SkillContextEntryDto;
  parent_input?: Record<string, unknown>;
}

// A reference to a chart carries no dialogue, even for pasted material.
export const versionFields = `v.id version_id,v.chart_id,v.generation,v.created_at,
 jsonb_build_object('skill',c.skill,'artifactTitle',c.title,'artifactData',v.result,
 'output',v.output, 'artifactType',CASE WHEN c.source='pasted' THEN 'user_pasted_board' ELSE 'skill.'||c.skill END)
 || CASE WHEN v.receipt IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('receipt',v.receipt,'chartInput',v.input) END
 || CASE WHEN v.parent_id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('revision', jsonb_build_object(
   'parentId',v.parent_id,'rootId',(SELECT id FROM chart_versions root WHERE root.chart_id=v.chart_id AND root.generation=1),
   'generation',v.generation,'changed',v.changed)) END AS entry`;
const versionJoin =
  'FROM chart_versions v JOIN charts c ON c.id=v.chart_id AND c.user_id=v.user_id';
export const messageVersionJoin = `LEFT JOIN LATERAL (
  SELECT ${versionFields} ${versionJoin}
  WHERE v.id=m.chart_version_id AND v.user_id=m.user_id
   AND (c.temporary_session_id IS NULL OR c.temporary_session_id=m.session_id)
) chart ON true`;

export function chartSummary(row: ChartVersion): SessionBoardSummaryDto {
  return {
    chart_id: row.chart_id,
    version_id: row.version_id,
    generation: row.generation,
    skill: row.entry.skill,
    created_at: row.created_at.toISOString(),
    ...boardIdentity(
      row.entry.skill,
      row.entry.artifactData,
      row.entry.artifactTitle,
    ),
  };
}
export function chartContext(row: ChartVersion) {
  return buildBoardContextFromEntry(
    { id: row.version_id, createdAt: row.created_at.toISOString() },
    row.entry,
  );
}

export async function findChartVersion(
  userId: string,
  versionId: string,
  sessionId?: string,
  db: DbQueryable = getDbPool(),
) {
  const {
    rows: [version],
  } = await db.query<ChartVersion>(
    `SELECT ${versionFields},p.input AS parent_input
    ${versionJoin} LEFT JOIN chart_versions p ON p.id=v.parent_id AND p.user_id=v.user_id
    WHERE v.id=$1 AND v.user_id=$2 AND c.archived_at IS NULL
    AND (c.temporary_session_id IS NULL OR (c.temporary_session_id=$3 AND EXISTS (
      SELECT 1 FROM chat_sessions WHERE id=$3 AND user_id=$2 AND deleted_at IS NULL)))`,
    [versionId, userId, sessionId ?? null],
  );
  return version && validStoredReceipt(version.entry) ? version : undefined;
}

export async function sessionCharts(
  userId: string,
  sessionId: string,
  db: DbQueryable = getDbPool(),
  options: { ids?: string[]; limit?: number } = {},
) {
  const { rows } = await db.query<ChartVersion>(
    `WITH used AS (
    SELECT m.chart_version_id AS id,m.session_sequence AS seq,1 AS position FROM messages m
     WHERE m.session_id=$1 AND m.user_id=$2 AND m.chart_version_id IS NOT NULL AND m.deleted_at IS NULL
    UNION ALL
    SELECT x.version_id, m.session_sequence,x.position FROM turn_charts x JOIN turns t USING(request_id)
    JOIN messages m ON m.id=t.user_message_id
    WHERE t.session_id=$1 AND x.user_id=$2 AND m.deleted_at IS NULL
  ), recent AS (SELECT DISTINCT ON(id) id, seq, position FROM used ORDER BY id,seq DESC)
  SELECT ${versionFields} ${versionJoin} JOIN recent r ON r.id=v.id
    WHERE v.user_id=$2 AND c.archived_at IS NULL AND (c.temporary_session_id IS NULL OR c.temporary_session_id=$1)
      AND ($3::text[] IS NULL OR r.id=ANY($3))
    ORDER BY r.seq DESC,r.position,v.id LIMIT $4`,
    [sessionId, userId, options.ids ?? null, options.limit ?? 100],
  );
  return rows.filter((x) => validStoredReceipt(x.entry));
}

export async function saveChartVersion(
  db: PoolClient,
  args: {
    userId: string;
    source: 'manual' | 'pasted' | 'agent';
    entry: SkillContextEntryDto;
    temporarySessionId?: string;
  },
): Promise<SavedChartDto> {
  const { userId, source, entry, temporarySessionId } = args;
  if (
    !validStoredReceipt(entry) ||
    (source !== 'pasted' && (!entry.receipt || !entry.chartInput))
  )
    throw new DirectPaipanError(
      'PAIPAN.PARAM_INVALID',
      '盘面凭据无效，请重新排盘。',
      409,
    );
  let chartId: string = 'chart-' + randomUUID();
  let generation = 1;
  if (entry.revision) {
    const {
      rows: [parent],
    } = await db.query(
      `SELECT c.id,v.generation FROM charts c JOIN chart_versions v ON c.id=v.chart_id
      WHERE v.id=$1 AND c.user_id=$2 AND c.skill=$3 AND c.archived_at IS NULL
      AND c.temporary_session_id IS NOT DISTINCT FROM $4::text FOR UPDATE OF c`,
      [
        entry.revision.parentId,
        userId,
        entry.skill,
        temporarySessionId ?? null,
      ],
    );
    if (!parent)
      throw new DirectPaipanError('PAIPAN.PARAM_INVALID', '原盘不可用', 404);
    chartId = parent.id;
    const {
      rows: [latest],
    } = await db.query(
      'SELECT max(generation) AS generation FROM chart_versions WHERE chart_id=$1',
      [chartId],
    );
    if (
      latest.generation !== parent.generation ||
      entry.revision.generation !== parent.generation + 1
    )
      throw new DirectPaipanError(
        'PAIPAN.PARAM_INVALID',
        '原盘已有新版本，请先查看最新参数。',
        409,
      );
    generation = parent.generation + 1;
  } else {
    await db.query(
      `INSERT INTO charts(id,user_id,skill,title,source,temporary_session_id)
    VALUES($1,$2,$3,$4,$5,$6)`,
      [
        chartId,
        userId,
        entry.skill,
        entry.artifactTitle || entry.skill,
        source,
        temporarySessionId ?? null,
      ],
    );
  }
  const versionId = 'version-' + randomUUID();
  await db.query(
    `INSERT INTO chart_versions(id,chart_id,user_id,generation,parent_id,changed,input,result,output,receipt)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      versionId,
      chartId,
      userId,
      generation,
      entry.revision?.parentId ?? null,
      entry.revision?.changed ?? [],
      entry.chartInput ?? null,
      JSON.stringify(entry.artifactData),
      entry.output,
      entry.receipt ?? null,
    ],
  );
  return { chart_id: chartId, version_id: versionId, generation };
}

import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import type {
  MemoryCommand,
  MemoryResult,
} from '@fateclaw/contracts/agent/memory';
import type {
  MemoryEvidenceDto,
  MemoryItemDto,
  MemoryJobDto,
  MemoryKind,
  MemoryListDto,
  MemoryRequestScope,
  MemorySettingsDto,
  MemoryStatusDto,
} from '@fateclaw/contracts/memory';
import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';
import { logger } from '#infrastructure/logger';
import {
  MemoryError,
  assertMemoryScopeCurrent,
  escapeMemoryLike,
  isoDate,
  memoryHash,
  validateMemoryContent,
  type MemoryItemRow,
  type MemoryJobRow,
} from './domain.js';
import {
  assertMemorySubject,
  beginBulkMemoryRemoval,
  ensureOwnerMemoryScope,
  getCurrentMemorySource,
  insertMemoryItem,
  indexMemoryText,
  lockMemoryRoot,
  memoryItemDto,
  memoryItemDtos,
  memorySettingsDto,
  revokeMemorySource,
  withMemoryReadTransaction,
  withMemoryTransaction,
} from './repository.js';
import { getMemoryRuntimePolicy } from './policy.js';
import {
  authorizeMemoryRecall,
  memoryHydration,
  prepareMemory,
  readMemory,
  searchMemory,
} from './retrieval.js';

export async function ownerMemorySnapshot(
  ownerUserId: string,
  subjectId?: string,
  db: DbQueryable = getDbPool(),
): Promise<MemoryRequestScope> {
  const root = await ensureOwnerMemoryScope(ownerUserId, db);
  const id = subjectId ?? `self:${ownerUserId}`;
  const entity = await db.query<{ id: string }>(
    'SELECT id FROM subjects WHERE id=$1 AND owner_user_id=$2 AND deleted_at IS NULL',
    [id, ownerUserId],
  );
  if (!entity.rows[0])
    throw new MemoryError('记忆主体不存在', 404, 'MEMORY.SUBJECT_MISSING');
  return {
    ownerUserId,
    subjectId: id,
    epoch: root.epoch,
    learningEnabled: root.learning_enabled,
    recallEnabled: root.recall_enabled,
    chatEditingEnabled: root.chat_editing_enabled,
    contextGeneration: 0,
    profileEnabled: true,
  };
}

export async function getMemorySettings(
  ownerUserId: string,
): Promise<MemorySettingsDto> {
  return memorySettingsDto(await ensureOwnerMemoryScope(ownerUserId));
}

export async function updateMemorySettings(
  ownerUserId: string,
  input: Partial<MemorySettingsDto> & { revision: number },
): Promise<MemorySettingsDto> {
  return withMemoryTransaction(async (db) => {
    const root = await ensureOwnerMemoryScope(ownerUserId, db);
    const locked = await lockMemoryRoot(root.owner_user_id, db);
    if (locked.revision !== input.revision)
      throw new MemoryError(
        '记忆设置已变化，请刷新后重试',
        409,
        'MEMORY.CONFLICT',
      );
    const learning = input.learning_enabled ?? locked.learning_enabled;
    const recall =
      learning &&
      (input.recall_enabled ?? input.learning_enabled ?? locked.recall_enabled);
    const editing =
      learning && (input.chat_editing_enabled ?? locked.chat_editing_enabled);
    if (
      typeof learning !== 'boolean' ||
      typeof recall !== 'boolean' ||
      typeof editing !== 'boolean'
    )
      throw new MemoryError('记忆开关格式错误');
    const { rows } = await db.query<import('./domain.js').MemoryScopeRow>(
      `UPDATE memory_settings SET learning_enabled=$2,recall_enabled=$3,chat_editing_enabled=$4,
       revision=revision+1,updated_at=clock_timestamp() WHERE owner_user_id=$1 RETURNING *`,
      [root.owner_user_id, learning, recall, editing],
    );
    if (!learning && locked.learning_enabled)
      await db.query(
        `UPDATE memory_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL,error_code='LEARNING_CHANGED',updated_at=clock_timestamp()
         WHERE owner_user_id=$1 AND state IN ('pending','running','paused')`,
        [ownerUserId],
      );
    return memorySettingsDto(rows[0]);
  });
}

export async function listMemory(
  ownerUserId: string,
  args: {
    q?: string;
    subjectId?: string;
    status?: string;
    kind?: string;
    cursor?: string;
    limit?: number;
  } = {},
): Promise<MemoryListDto> {
  const root = await ensureOwnerMemoryScope(ownerUserId);
  const limit = Math.min(Math.max(args.limit ?? 30, 1), 100);
  let cursor: { id: string; at: string } | null = null;
  if (args.cursor) {
    try {
      const parsed = JSON.parse(
        Buffer.from(args.cursor, 'base64url').toString(),
      ) as { id?: unknown; at?: unknown };
      if (
        typeof parsed.id === 'string' &&
        typeof parsed.at === 'string' &&
        Number.isFinite(Date.parse(parsed.at))
      )
        cursor = { id: parsed.id, at: parsed.at };
      else throw new Error('Invalid cursor');
    } catch {
      throw new MemoryError('记忆分页参数无效');
    }
  }
  const status = args.status ?? 'active';
  if (
    !['active', 'superseded', 'disputed', 'forgotten', 'all'].includes(status)
  )
    throw new MemoryError('记忆状态无效');
  const { rows } = await getDbPool().query<
    MemoryItemRow & { cursor_at: string }
  >(
    `SELECT i.*,i.updated_at::text AS cursor_at FROM memory_items i JOIN subjects e ON e.id=i.subject_id
     WHERE i.owner_user_id=$1
      AND ($2::text IS NULL OR i.subject_id=$2) AND ($3='all' OR i.status=$3)
      AND ($4::text IS NULL OR i.kind=$4) AND ($5::text IS NULL OR i.content ILIKE $5)
      AND ($6::text IS NULL OR (i.updated_at,i.id)<($8::timestamptz,$6::text)) AND e.deleted_at IS NULL
     ORDER BY i.updated_at DESC,i.id DESC LIMIT $7`,
    [
      ownerUserId,
      args.subjectId ?? null,
      status,
      args.kind ?? null,
      args.q ? `%${escapeMemoryLike(args.q)}%` : null,
      cursor?.id ?? null,
      limit + 1,
      cursor?.at ?? null,
    ],
  );
  const subjects = await getDbPool().query<{
    id: string;
    kind: 'self' | 'other' | 'unresolved';
    name: string;
  }>(
    `SELECT id,kind,name FROM subjects WHERE owner_user_id=$1 AND deleted_at IS NULL ORDER BY kind,name`,
    [ownerUserId],
  );
  const selected = rows.slice(0, limit);
  return {
    items: await memoryItemDtos(selected),
    subjects: subjects.rows,
    next_cursor:
      rows.length > limit
        ? Buffer.from(
            JSON.stringify({
              id: selected.at(-1)!.id,
              at: selected.at(-1)!.cursor_at,
            }),
          ).toString('base64url')
        : null,
    settings: memorySettingsDto(root),
  };
}

async function addManualSource(
  db: pg.PoolClient,
  scope: MemoryRequestScope,
  content: string,
) {
  const id = randomUUID();
  const { rows } = await db.query<import('./domain.js').MemorySourceRow>(
    `INSERT INTO memory_sources(id,owner_user_id,subject_id,source_kind,source_role,source_ref,manual_content,
      content_hash,observed_at,epoch,learning_enabled,identity_snapshot)
     VALUES($1,$2,$3,'manual','manual',$1,$4,$5,clock_timestamp(),$6,false,$7) RETURNING *`,
    [
      id,
      scope.ownerUserId,
      scope.subjectId,
      content,
      memoryHash(content),
      scope.epoch,
      JSON.stringify(scope),
    ],
  );
  return rows[0];
}

export async function createManualMemory(
  ownerUserId: string,
  input: { content: string; kind?: MemoryKind; subject_id?: string },
): Promise<MemoryItemDto> {
  const content = validateMemoryContent(input.content);
  return withMemoryTransaction(async (db) => {
    const scope = await ownerMemorySnapshot(ownerUserId, input.subject_id, db);
    await lockMemoryRoot(scope.ownerUserId, db);
    const source = await addManualSource(db, scope, content);
    const item = await insertMemoryItem(db, {
      scope,
      content,
      kind: input.kind,
      origin: 'manual',
      source,
      quote: content,
    });
    return memoryItemDto(item, db);
  });
}

export async function editMemoryItem(
  db: pg.PoolClient,
  scope: MemoryRequestScope,
  id: string,
  revision: number,
  content: string,
  origin: 'manual' | 'explicit',
): Promise<MemoryItemRow> {
  const root = await lockMemoryRoot(scope.ownerUserId, db);
  if (root.epoch !== scope.epoch)
    throw new MemoryError('记忆已变化，请刷新后重试', 409, 'MEMORY.CONFLICT');
  const { rows } = await db.query<MemoryItemRow>(
    "SELECT * FROM memory_items WHERE id=$1 AND owner_user_id=$2 AND revision=$3 AND status='active' FOR UPDATE",
    [id, scope.ownerUserId, revision],
  );
  const previous = rows[0];
  if (!previous)
    throw new MemoryError(
      '记忆已被更新或遗忘，请刷新后重试',
      409,
      'MEMORY.CONFLICT',
    );
  const actualScope = {
    ...scope,
    subjectId: previous.subject_id,
  };
  if (origin === 'explicit')
    await assertMemorySubject(scope, previous.subject_id, db);
  const source = await addManualSource(db, actualScope, content);
  return insertMemoryItem(db, {
    scope: actualScope,
    content,
    kind: previous.kind,
    factKey: previous.fact_key,
    origin,
    source,
    quote: content,
    supersedesId: previous.id,
  });
}

export async function updateManualMemory(
  ownerUserId: string,
  id: string,
  input: { content: string; revision: number },
): Promise<MemoryItemDto> {
  const content = validateMemoryContent(input.content);
  return withMemoryTransaction(async (db) => {
    const scope = await ownerMemorySnapshot(ownerUserId, undefined, db);
    await lockMemoryRoot(scope.ownerUserId, db);
    return memoryItemDto(
      await editMemoryItem(db, scope, id, input.revision, content, 'manual'),
      db,
    );
  });
}

export async function forgetMemoryItem(
  db: pg.PoolClient,
  ownerUserId: string,
  id: string,
  revision?: number,
): Promise<void> {
  const root = await ensureOwnerMemoryScope(ownerUserId, db);
  await lockMemoryRoot(root.owner_user_id, db);
  const { rows } = await db.query<MemoryItemRow>(
    'SELECT * FROM memory_items WHERE id=$1 AND owner_user_id=$2 FOR UPDATE',
    [id, ownerUserId],
  );
  const item = rows[0];
  if (!item) throw new MemoryError('记忆不存在', 404, 'MEMORY.NOT_FOUND');
  if (revision !== undefined && item.revision !== revision)
    throw new MemoryError(
      '记忆版本已变化，请刷新后重试',
      409,
      'MEMORY.CONFLICT',
    );
  if (item.status === 'forgotten') return;
  const linked = await db.query<{ family_id: string }>(
    `WITH RECURSIVE families(family_id) AS (
       SELECT $1::text UNION
       SELECT CASE WHEN original.family_id=f.family_id THEN target.family_id ELSE original.family_id END
       FROM families f JOIN memory_items original ON original.owner_user_id=$2 AND original.subject_id=$3
       JOIN memory_items target ON target.id=original.merged_into_id AND target.owner_user_id=$2
         AND target.subject_id=$3
       WHERE original.family_id=f.family_id OR target.family_id=f.family_id
     ) SELECT family_id FROM families`,
    [item.family_id, ownerUserId, item.subject_id],
  );
  const familyIds = linked.rows.map((row) => row.family_id);
  const evidence = await db.query<{
    source_id: string;
    quote: string;
    quote_start: number | null;
    quote_end: number | null;
    source_ref: string;
    source_hash: string;
  }>(
    `SELECT e.source_id,e.quote,e.quote_start,e.quote_end,s.source_ref,s.content_hash AS source_hash FROM memory_evidence e JOIN memory_sources s ON s.id=e.source_id
     WHERE e.item_id IN(SELECT id FROM memory_items WHERE family_id=ANY($1::text[])) AND e.revoked_at IS NULL`,
    [familyIds],
  );
  const sequence = await db.query<{ cutoff: string }>(
    'SELECT COALESCE(max(source_sequence),0)::text AS cutoff FROM memory_sources WHERE owner_user_id=$1',
    [ownerUserId],
  );
  await db.query(
    `INSERT INTO memory_exclusions(owner_user_id,subject_id,family_id,fact_key,content_hash,cutoff_sequence)
     SELECT DISTINCT owner_user_id,subject_id,family_id,fact_key,content_hash,$3::bigint
     FROM memory_items WHERE owner_user_id=$1 AND family_id=ANY($2::text[])`,
    [ownerUserId, familyIds, sequence.rows[0].cutoff],
  );
  for (const proof of evidence.rows) {
    const source = await getCurrentMemorySource(proof.source_id, db);
    const ranges: Array<{ start: number; end: number }> = [];
    if (source && proof.quote) {
      for (
        let offset = source.content.indexOf(proof.quote);
        offset >= 0;
        offset = source.content.indexOf(proof.quote, offset + 1)
      )
        ranges.push({ start: offset, end: offset + proof.quote.length });
    }
    if (
      !ranges.length &&
      proof.quote_start !== null &&
      proof.quote_end !== null
    )
      ranges.push({ start: proof.quote_start, end: proof.quote_end });
    for (const range of ranges)
      await db.query(
        `INSERT INTO memory_exclusions(owner_user_id,subject_id,source_id,source_ref,source_hash,family_id,content_hash,quote_start,quote_end,cutoff_sequence,reason)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'forgotten_fact')`,
        [
          ownerUserId,
          item.subject_id,
          proof.source_id,
          proof.source_ref,
          proof.source_hash,
          item.family_id,
          item.content_hash,
          range.start,
          range.end,
          sequence.rows[0].cutoff,
        ],
      );
  }
  const changed = await db.query<{ id: string }>(
    "UPDATE memory_items SET status='forgotten',content='[已遗忘]',updated_at=clock_timestamp() WHERE family_id=ANY($1::text[]) RETURNING id",
    [familyIds],
  );
  await db.query(
    "UPDATE memory_evidence SET revoked_at=clock_timestamp(),quote='' WHERE item_id=ANY($1::text[])",
    [changed.rows.map((r) => r.id)],
  );
  await db.query(
    "DELETE FROM memory_index_entries WHERE object_kind='item' AND object_id=ANY($1::text[])",
    [changed.rows.map((r) => r.id)],
  );
  const overlapping = await db.query<{ item_id: string }>(
    `UPDATE memory_evidence e SET revoked_at=clock_timestamp(),quote='' WHERE e.revoked_at IS NULL
     AND EXISTS(SELECT 1 FROM memory_exclusions x WHERE x.owner_user_id=$1 AND x.reason='forgotten_fact' AND x.family_id=$2
       AND x.source_id=e.source_id AND e.quote_start<x.quote_end AND e.quote_end>x.quote_start) RETURNING e.item_id`,
    [ownerUserId, item.family_id],
  );
  if (overlapping.rows.length) {
    await db.query(
      `UPDATE memory_items i SET status='forgotten',content='[来源已撤销]',updated_at=clock_timestamp()
      WHERE i.id=ANY($1::text[]) AND NOT EXISTS(SELECT 1 FROM memory_evidence e WHERE e.item_id=i.id AND e.revoked_at IS NULL)`,
      [overlapping.rows.map((row) => row.item_id)],
    );
    await db.query(
      "DELETE FROM memory_index_entries x WHERE object_kind='item' AND object_id=ANY($1::text[]) AND EXISTS(SELECT 1 FROM memory_items i WHERE i.id=x.object_id AND i.status='forgotten')",
      [overlapping.rows.map((row) => row.item_id)],
    );
  }
  for (const proof of evidence.rows) {
    await db.query(
      "DELETE FROM memory_index_entries WHERE object_kind='source' AND object_id=$1",
      [proof.source_id],
    );
    const source = await getCurrentMemorySource(proof.source_id, db);
    if (source)
      await indexMemoryText(db, {
        ownerUserId,
        subjectId: source.subject_id,
        kind: 'source',
        id: source.id,
        revision: source.revision,
        text: source.content,
      });
  }
}

export async function forgetManualMemory(
  ownerUserId: string,
  id: string,
  revision?: number,
): Promise<void> {
  await withMemoryTransaction((db) =>
    forgetMemoryItem(db, ownerUserId, id, revision),
  );
}

export async function getMemoryEvidence(
  ownerUserId: string,
  itemId: string,
): Promise<{ evidence: MemoryEvidenceDto[] }> {
  const exists = await getDbPool().query(
    'SELECT 1 FROM memory_items WHERE id=$1 AND owner_user_id=$2',
    [itemId, ownerUserId],
  );
  if (!exists.rows[0])
    throw new MemoryError('记忆不存在', 404, 'MEMORY.NOT_FOUND');
  const { rows } = await getDbPool().query<{
    id: string;
    source_id: string;
    source_revision: number;
    source_hash: string;
    quote: string;
    session_id: string | null;
    message_id: string | null;
    source_role: MemoryEvidenceDto['source_role'];
    observed_at: Date | string;
    excluded_at: Date | string | null;
  }>(
    `SELECT e.id,e.source_id,e.source_revision,e.source_hash,e.quote,s.session_id,s.message_id,s.source_role,s.observed_at,s.excluded_at
     FROM memory_evidence e JOIN memory_sources s ON s.id=e.source_id
     WHERE e.item_id=$1 AND s.owner_user_id=$2 AND e.revoked_at IS NULL ORDER BY s.observed_at DESC`,
    [itemId, ownerUserId],
  );
  const evidence: MemoryEvidenceDto[] = [];
  for (const row of rows) {
    const current = await getCurrentMemorySource(row.source_id);
    const available = Boolean(
      current &&
      current.revision === row.source_revision &&
      current.content_hash === row.source_hash &&
      current.content.includes(row.quote),
    );
    evidence.push({
      id: row.id,
      source_id: row.source_id,
      source_revision: row.source_revision,
      session_id: row.session_id,
      message_id: row.message_id,
      source_role: row.source_role,
      quote: available ? row.quote : '[来源已变化或撤销]',
      observed_at: isoDate(row.observed_at),
      source_available: available,
    });
  }
  return { evidence };
}

export async function excludeMemorySource(
  ownerUserId: string,
  sourceId: string,
): Promise<void> {
  await withMemoryTransaction(async (db) => {
    const root = await ensureOwnerMemoryScope(ownerUserId, db);
    await lockMemoryRoot(root.owner_user_id, db);
    const { rows } = await db.query<{
      subject_id: string;
      source_sequence: string;
      source_ref: string;
      content_hash: string;
    }>(
      'SELECT subject_id,source_sequence,source_ref,content_hash FROM memory_sources WHERE id=$1 AND owner_user_id=$2',
      [sourceId, ownerUserId],
    );
    if (!rows[0])
      throw new MemoryError('记忆来源不存在', 404, 'MEMORY.SOURCE_MISSING');
    await db.query(
      "INSERT INTO memory_exclusions(owner_user_id,subject_id,source_id,source_ref,source_hash,cutoff_sequence,reason) VALUES($1,$2,$3,$4,NULL,$5,'source_excluded')",
      [
        ownerUserId,
        rows[0].subject_id,
        sourceId,
        rows[0].source_ref,
        rows[0].source_sequence,
      ],
    );
    await revokeMemorySource(db, sourceId);
  });
}

export async function clearMemory(
  ownerUserId: string,
  resetContext = false,
): Promise<MemorySettingsDto> {
  return withMemoryTransaction((db) =>
    clearMemoryInTransaction(db, ownerUserId, resetContext),
  );
}
export async function clearMemoryInTransaction(
  db: pg.PoolClient,
  ownerUserId: string,
  resetContext: boolean,
) {
  const root = await ensureOwnerMemoryScope(ownerUserId, db);
  await lockMemoryRoot(root.owner_user_id, db);
  const { rows } = await db.query<import('./domain.js').MemoryScopeRow>(
    `UPDATE memory_settings SET epoch=epoch+1,revision=revision+1,cleared_at=clock_timestamp(),updated_at=clock_timestamp()
       WHERE owner_user_id=$1 RETURNING *`,
    [root.owner_user_id],
  );
  await db.query(
    "UPDATE memory_jobs SET state='cancelled',lease_token=NULL,lease_until=NULL,error_code='MEMORY_CLEARED' WHERE owner_user_id=$1 AND state IN ('pending','running','paused','failed')",
    [ownerUserId],
  );
  await db.query(
    "UPDATE memory_items SET status='forgotten',content='[已遗忘]' WHERE owner_user_id=$1",
    [ownerUserId],
  );
  await db.query(
    "UPDATE memory_evidence SET revoked_at=clock_timestamp(),quote='' WHERE item_id IN(SELECT id FROM memory_items WHERE owner_user_id=$1)",
    [ownerUserId],
  );
  await beginBulkMemoryRemoval(db);
  await db.query(
    'UPDATE memory_sources SET excluded_at=clock_timestamp(),manual_content=NULL WHERE owner_user_id=$1',
    [ownerUserId],
  );
  await db.query('DELETE FROM memory_index_entries WHERE owner_user_id=$1', [
    ownerUserId,
  ]);
  if (resetContext) {
    await db.query(
      'UPDATE chat_sessions SET memory_context_generation=memory_context_generation+1 WHERE user_id=$1',
      [ownerUserId],
    );
    await db.query(
      "UPDATE turns SET cancel_requested_at=COALESCE(cancel_requested_at,clock_timestamp()) WHERE owner_user_id=$1 AND state IN ('queued','running')",
      [ownerUserId],
    );
  }
  return memorySettingsDto(rows[0]);
}

async function activeRequest(
  request: MemoryCommand,
  db: DbQueryable = getDbPool(),
  lock = false,
) {
  const { rows } = await db.query<{
    memory_action?: string;
    memory_scope: MemoryRequestScope | null;
    session_id: string;
    user_message_id: string | null;
  }>(
    `SELECT r.input->>'memoryAction' AS memory_action,r.memory_scope,r.session_id,r.user_message_id
     FROM turns r JOIN chat_sessions s ON s.id=r.session_id AND s.user_id=r.owner_user_id
     JOIN memory_settings p ON p.owner_user_id=r.owner_user_id
     JOIN memory_control c ON c.id='default' AND c.enabled AND c.revision=(r.memory_scope->>'controlRevision')::int
     WHERE r.request_id=$1 AND r.execution_id=$2 AND r.execution_epoch=$3 AND r.state='running'
       AND r.lease_until>clock_timestamp() AND r.cancel_requested_at IS NULL AND r.deadline_at>clock_timestamp()
       AND s.deleted_at IS NULL AND NOT s.temporary AND (r.input->>'skipMemory') IS DISTINCT FROM 'true'
       AND r.owner_user_id=r.memory_scope->>'ownerUserId' AND p.revision=(r.memory_scope->>'settingsRevision')::int
       AND s.memory_context_generation=(r.memory_scope->>'contextGeneration')::int ${lock ? 'FOR UPDATE OF r' : ''}`,
    [request.requestId, request.executionId, request.epoch],
  );
  if (!rows[0]?.memory_scope)
    throw new MemoryError(
      '记忆请求已结束或未获得授权',
      403,
      'MEMORY.REQUEST_INACTIVE',
    );
  return { ...rows[0], scope: rows[0].memory_scope };
}

class MemoryDeadlineError extends Error {}

async function readWithinDeadline(
  request: MemoryCommand & {
    operation: Extract<
      MemoryCommand['operation'],
      { mode: 'prepare' | 'read' | 'search' }
    >;
  },
): Promise<MemoryResult> {
  const policy = await getMemoryRuntimePolicy();
  const operation = request.operation;
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let scope: MemoryRequestScope | undefined;
  const run = withMemoryReadTransaction(
    async (db) => {
      const admitted = await activeRequest(request, db);
      scope = admitted.scope;
      const context = await authorizeMemoryRecall(
        db,
        admitted.scope,
        policy,
        controller.signal,
      );
      if (!context) return memoryHydration(admitted.scope, policy, 'disabled');
      if (operation.mode === 'prepare')
        return prepareMemory(context, {
          query: operation.query,
          references: operation.references,
          sessionId: admitted.session_id,
        });
      if (operation.mode === 'search')
        return searchMemory(context, operation, admitted.session_id);
      return readMemory(context, operation.references);
    },
    { timeoutMs: policy.recall_timeout_ms },
  );
  run.catch(() => undefined);
  try {
    const hydration = await Promise.race([
      run,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new MemoryDeadlineError());
        }, policy.recall_timeout_ms);
      }),
    ]);
    const ids = hydration.excerpts
      .filter((x) => x.reference.kind === 'item')
      .map((x) => x.reference.id);
    if (ids.length && scope) {
      void getDbPool()
        .query(
          `UPDATE memory_items SET last_recalled_at=now()
       WHERE owner_user_id=$1 AND id=ANY($2::text[]) AND status='active'
       AND (last_recalled_at IS NULL OR last_recalled_at<now()-interval '1 day')`,
          [scope.ownerUserId, ids],
        )
        .catch(() => logger.debug('记忆引用统计暂不可用'));
    }
    return { ok: true, mode: operation.mode, hydration };
  } catch (error) {
    const timedOut =
      error instanceof MemoryDeadlineError ||
      (error as { code?: string } | null)?.code === '57014';
    if (operation.mode === 'prepare' || timedOut) {
      if (!(error instanceof MemoryError) && !timedOut)
        logger.warn(
          {
            requestId: request.requestId,
            errorType: error instanceof Error ? error.name : 'unknown',
          },
          'Memory recall failed; the turn continues without memory',
        );
      if (!scope)
        throw new MemoryError('记忆暂时不可用', 503, 'MEMORY.UNAVAILABLE');
      return {
        ok: true,
        mode: operation.mode,
        hydration: memoryHydration(scope, policy, 'unavailable'),
      };
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function executeMemoryOperation(
  request: MemoryCommand,
): Promise<MemoryResult> {
  const operation = request.operation;
  if (
    operation.mode === 'prepare' ||
    operation.mode === 'read' ||
    operation.mode === 'search'
  )
    return readWithinDeadline({ ...request, operation });
  return withMemoryTransaction<MemoryResult>(async (db) => {
    const admitted = await activeRequest(request, db);
    const scope = admitted.scope;
    const root = await lockMemoryRoot(scope.ownerUserId, db);
    await activeRequest(request, db, true);
    assertMemoryScopeCurrent(scope, root, 'edit');
    if (admitted.memory_action !== operation.mode)
      throw new MemoryError(
        '请先在工具中允许本轮的记忆操作。',
        403,
        'MEMORY.ACTION_REQUIRED',
      );
    const hash = memoryHash(JSON.stringify(operation));
    const prior = await db.query<{
      operation_hash: string;
      result: MemoryResult;
    }>(
      'SELECT operation_hash,result FROM memory_tool_results WHERE request_id=$1 AND tool_call_id=$2',
      [request.requestId, operation.toolCallId],
    );
    if (prior.rows[0]) {
      if (prior.rows[0].operation_hash !== hash)
        throw new MemoryError(
          '工具重试参数已变化',
          409,
          'MEMORY.TOOL_CONFLICT',
        );
      return prior.rows[0].result;
    }
    if (
      (
        await db.query(
          'SELECT 1 FROM memory_tool_results WHERE request_id=$1 LIMIT 1',
          [request.requestId],
        )
      ).rowCount
    )
      throw new MemoryError('本轮记忆操作已完成。', 409, 'MEMORY.ACTION_USED');
    let result: MemoryResult;
    if (operation.mode === 'remember') {
      if (
        operation.sourceMessageId &&
        operation.sourceMessageId !== admitted.user_message_id
      )
        throw new MemoryError(
          '只能保存本轮明确提供的原话。',
          403,
          'MEMORY.EVIDENCE_REQUIRED',
        );
      const content = validateMemoryContent(operation.content);
      const subjectId = operation.subjectId ?? scope.subjectId;
      await assertMemorySubject(scope, subjectId, db);
      const found = await db.query<{ id: string }>(
        `SELECT id FROM memory_sources WHERE owner_user_id=$1 AND session_id=$2
           AND message_id=$3 AND source_kind='message' AND source_role='user' AND excluded_at IS NULL
           AND identity_snapshot->>'contextGeneration'=$4
         ORDER BY revision DESC LIMIT 1`,
        [
          scope.ownerUserId,
          admitted.session_id,
          operation.sourceMessageId ?? admitted.user_message_id,
          String(scope.contextGeneration),
        ],
      );
      const source = found.rows[0]
        ? await getCurrentMemorySource(found.rows[0].id, db)
        : null;
      if (!source || !source.content.includes(content))
        throw new MemoryError(
          '请忠实保存用户原话，并引用本次已授权的用户消息',
          400,
          'MEMORY.EVIDENCE_REQUIRED',
        );
      const item = await insertMemoryItem(db, {
        scope,
        subjectId,
        content,
        kind: operation.kind,
        origin: 'explicit',
        source,
        quote: content,
      });
      result = {
        ok: true,
        mode: 'remember',
        reference: { kind: 'item', id: item.id, revision: item.revision },
      };
    } else if (operation.mode === 'update') {
      const item = await editMemoryItem(
        db,
        scope,
        operation.id,
        operation.revision,
        validateMemoryContent(operation.content),
        'explicit',
      );
      result = {
        ok: true,
        mode: 'update',
        reference: { kind: 'item', id: item.id, revision: item.revision },
      };
    } else {
      const item = await db.query<{ subject_id: string }>(
        'SELECT subject_id FROM memory_items WHERE id=$1 AND owner_user_id=$2',
        [operation.id, scope.ownerUserId],
      );
      if (!item.rows[0])
        throw new MemoryError(
          '记忆不存在或未授权',
          403,
          'MEMORY.AUDIENCE_DENIED',
        );
      await assertMemorySubject(scope, item.rows[0].subject_id, db);
      await forgetMemoryItem(
        db,
        scope.ownerUserId,
        operation.id,
        operation.revision,
      );
      result = { ok: true, mode: 'forget', forgottenId: operation.id };
    }
    await db.query(
      'INSERT INTO memory_tool_results(owner_user_id,request_id,tool_call_id,operation_hash,result) VALUES($1,$2,$3,$4,$5)',
      [
        scope.ownerUserId,
        request.requestId,
        operation.toolCallId,
        hash,
        JSON.stringify(result),
      ],
    );
    return result;
  });
}

export function memoryJobDto(job: MemoryJobRow): MemoryJobDto {
  return {
    id: job.id,
    kind: job.kind,
    state: job.state,
    attempts: job.attempts,
    processed_count: job.processed_count,
    total_count: job.total_count,
    error_code: job.error_code,
    created_at: isoDate(job.created_at),
    updated_at: isoDate(job.updated_at),
  };
}

type OriginCounts = Record<MemoryItemDto['origin'], number>;
export function memoryStatus(): Promise<
  MemoryStatusDto & { by_origin: OriginCounts }
>;
export function memoryStatus(ownerUserId: string): Promise<MemoryStatusDto>;
export async function memoryStatus(
  ownerUserId?: string,
): Promise<MemoryStatusDto & { by_origin?: OriginCounts }> {
  const db = getDbPool();
  const count = await db.query<{
    pending_jobs: string;
    failed_jobs: string;
    active_items: string;
    by_origin: OriginCounts;
    indexed_items: string;
  }>(
    `SELECT (SELECT count(*) FROM memory_jobs WHERE ($1::text IS NULL OR owner_user_id=$1) AND state IN ('pending','running'))::text AS pending_jobs,
      (SELECT count(*) FROM memory_jobs WHERE ($1::text IS NULL OR owner_user_id=$1) AND state='failed')::text AS failed_jobs,
      count(*)::text AS active_items,
      CASE WHEN $1::text IS NULL THEN jsonb_build_object(
        'automatic',count(*) FILTER(WHERE origin='automatic'),
        'explicit',count(*) FILTER(WHERE origin='explicit'),
        'manual',count(*) FILTER(WHERE origin='manual')
      ) END AS by_origin,
      (SELECT count(DISTINCT object_id) FROM memory_index_entries WHERE owner_user_id=$1 AND object_kind='item')::text AS indexed_items
     FROM memory_items WHERE ($1::text IS NULL OR owner_user_id=$1) AND status='active'`,
    [ownerUserId ?? null],
  );
  const jobs = await db.query<MemoryJobRow>(
    `SELECT id,kind,state,attempts,processed_count,total_count,error_code,created_at,updated_at
    FROM memory_jobs WHERE ($1::text IS NULL AND state='failed') OR owner_user_id=$1
    ORDER BY CASE WHEN kind='backfill' AND state IN ('pending','running','paused') THEN 0 ELSE 1 END,created_at DESC,id DESC LIMIT 20`,
    [ownerUserId ?? null],
  );
  const row = count.rows[0];
  return {
    pending_jobs: Number(row.pending_jobs),
    failed_jobs: Number(row.failed_jobs),
    active_items: Number(row.active_items),
    ...(ownerUserId === undefined ? { by_origin: row.by_origin } : {}),
    indexed_items: Number(row.indexed_items),
    recent_jobs: jobs.rows.map(memoryJobDto),
  };
}

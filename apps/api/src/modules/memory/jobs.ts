import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import {
  type MemoryJobDto,
  type MemoryRequestScope,
  type MemoryRuntimePolicy,
} from '@fateclaw/contracts/memory';
import { isMemoryIsoInstant } from '@fateclaw/contracts/agent/memory';
import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';
import {
  MemoryError,
  isoDate,
  memoryHash,
  durableMemoryStatement,
  inactiveAutomaticMemory,
  memorySourceHasNoStatement,
  memoryStatementText,
  type MemoryItemRow,
  type MemoryJobRow,
  type MemoryScopeRow,
} from './domain.js';
import {
  assertMemorySubject,
  captureMemorySource,
  ensureOwnerMemoryScope,
  getCurrentMemorySource,
  insertMemoryItem,
  lockMemoryRoot,
  queueMemoryJob,
  readMemoryRoot,
  reauthorizeMemorySourceForBackfill,
  withMemoryTransaction,
} from './repository.js';
import { getMemoryRuntimePolicy } from './policy.js';
import {
  assertMemoryBudgetOpen,
  reserveMemoryBudget,
  releaseUnsentMemoryBudget,
  settleMemoryBudget,
  type MemoryBudgetReservation,
} from './budget.js';
import {
  estimateMemoryExtractionInput,
  extractMemoryCandidates,
  type MemoryExistingFact,
  type MemorySourceInput,
} from './extraction.js';
import {
  MemoryModelError,
  type MemoryModelResolver,
  type MemoryModelResult,
  type MemoryTextRunner,
} from './model-client.js';

type CurrentSource = NonNullable<
  Awaited<ReturnType<typeof getCurrentMemorySource>>
>;

export interface MemoryJobProcessors {
  extract: typeof extractMemoryCandidates;
}

export interface MemoryJobOptions {
  signal?: AbortSignal;
  processors?: Partial<MemoryJobProcessors>;
  modelOptions?: {
    runner?: MemoryTextRunner;
    resolveModel?: MemoryModelResolver;
  };
}

class StaleMemoryJob extends MemoryError {
  constructor(code = 'MEMORY.REVOKED') {
    super('记忆任务的来源、设置或租约已变化。', 409, code);
  }
}

export async function claimMemoryJobs(
  policy: MemoryRuntimePolicy,
  limit = policy.worker_concurrency,
  db: DbQueryable = getDbPool(),
): Promise<MemoryJobRow[]> {
  if (!policy.enabled || limit < 1) return [];
  const { rows } = await db.query<MemoryJobRow>(
    `WITH exhausted AS (
       UPDATE memory_jobs SET state='failed',lease_token=NULL,lease_until=NULL,
         error_code=COALESCE(error_code,'MEMORY.ATTEMPTS_EXHAUSTED'),updated_at=clock_timestamp()
       WHERE attempts>=$1 AND (state='pending' OR state='running' AND lease_until<=clock_timestamp())
     ), owners AS MATERIALIZED (
       SELECT root.owner_user_id,root.last_job_claimed_at
       FROM memory_settings root WHERE EXISTS(
         SELECT 1 FROM memory_jobs j WHERE j.owner_user_id=root.owner_user_id AND j.attempts<$1
           AND j.next_attempt_at<=clock_timestamp()
           AND (j.state='pending' OR j.state='running' AND j.lease_until<=clock_timestamp()))
       ORDER BY root.last_job_claimed_at NULLS FIRST,root.owner_user_id
       FOR NO KEY UPDATE OF root SKIP LOCKED LIMIT $2
     ), ranked AS (
       SELECT eligible.id,row_number() OVER(PARTITION BY eligible.owner_user_id
         ORDER BY priority,created_at,eligible.id) AS turn,priority,created_at,owners.last_job_claimed_at
       FROM (SELECT id,owner_user_id,created_at,
           CASE WHEN kind='extract' AND NOT(payload ? 'backfillJobId') THEN 0 WHEN kind='extract' THEN 1 ELSE 2 END AS priority
         FROM memory_jobs
         WHERE attempts<$1 AND next_attempt_at<=clock_timestamp()
           AND (state='pending' OR state='running' AND lease_until<=clock_timestamp())) eligible
       JOIN owners ON owners.owner_user_id=eligible.owner_user_id
     ), candidates AS (
       SELECT j.id FROM memory_jobs j JOIN ranked r ON r.id=j.id
       WHERE j.attempts<$1 AND (j.state='pending' OR j.state='running' AND j.lease_until<=clock_timestamp())
       ORDER BY r.turn,r.last_job_claimed_at NULLS FIRST,r.priority,r.created_at,j.id
       FOR UPDATE OF j SKIP LOCKED LIMIT $2
     ), claimed AS (
       UPDATE memory_jobs j SET state='running',attempts=j.attempts+1,
       lease_token=gen_random_uuid()::text,lease_until=clock_timestamp()+$3::int*interval '1 millisecond',
       error_code=NULL,updated_at=clock_timestamp()
       FROM candidates c WHERE j.id=c.id RETURNING j.*
     ), served AS (
       UPDATE memory_settings root SET last_job_claimed_at=clock_timestamp()
       WHERE root.owner_user_id IN(SELECT owner_user_id FROM claimed)
       RETURNING root.owner_user_id
     ) SELECT claimed.* FROM claimed`,
    [
      policy.max_attempts,
      Math.min(limit, policy.worker_concurrency),
      policy.job_timeout_ms + 15_000,
    ],
  );
  return rows;
}

async function assertLease(
  job: MemoryJobRow,
  db: DbQueryable,
  lock = false,
): Promise<MemoryJobRow> {
  const { rows } = await db.query<MemoryJobRow>(
    `SELECT * FROM memory_jobs WHERE id=$1 AND state='running' AND lease_token=$2
       AND lease_until>clock_timestamp() ${lock ? 'FOR UPDATE' : ''}`,
    [job.id, job.lease_token],
  );
  if (!rows[0]) throw new StaleMemoryJob('MEMORY.LEASE_LOST');
  return rows[0];
}

async function jobScope(
  job: MemoryJobRow,
  db: DbQueryable,
  root?: MemoryScopeRow,
  needsLearning = false,
  identity?: MemoryRequestScope,
): Promise<MemoryRequestScope> {
  const current = root ?? (await readMemoryRoot(job.owner_user_id, db));
  if (
    current.owner_user_id !== job.owner_user_id ||
    current.epoch !== job.epoch
  )
    throw new StaleMemoryJob();
  if (needsLearning && !current.learning_enabled)
    throw new StaleMemoryJob('MEMORY.LEARNING_CHANGED');
  if (
    identity &&
    (identity.ownerUserId !== job.owner_user_id ||
      identity.subjectId !== job.subject_id ||
      identity.epoch !== job.epoch)
  )
    throw new StaleMemoryJob('MEMORY.SOURCE_CHANGED');
  const scope: MemoryRequestScope = {
    ownerUserId: job.owner_user_id,
    subjectId: job.subject_id ?? 'self:' + job.owner_user_id,
    epoch: current.epoch,
    learningEnabled: current.learning_enabled,
    recallEnabled: current.recall_enabled,
    chatEditingEnabled: current.chat_editing_enabled,
    contextGeneration: identity?.contextGeneration ?? 0,
    profileEnabled: false,
  };
  await assertMemorySubject(scope, scope.subjectId, db);
  return scope;
}

function explicitBackfill(job: MemoryJobRow): boolean {
  return (
    job.event_type === 'explicit_backfill_grant' ||
    (typeof job.payload.backfillJobId === 'string' &&
      job.payload.backfillJobId.length > 0)
  );
}

export async function assertAutomaticMemorySourceCurrent(
  job: MemoryJobRow,
  source: CurrentSource,
  db: DbQueryable = getDbPool(),
): Promise<void> {
  if (source.source_kind !== 'message') return;
  const {
    rows: [session],
  } = await db.query(
    `SELECT s.memory_learning_enabled,s.memory_context_generation
    FROM chat_sessions s JOIN messages m ON m.session_id=s.id AND m.user_id=s.user_id
    WHERE s.id=$1 AND s.user_id=$2 AND m.id=$3 AND s.deleted_at IS NULL AND NOT s.temporary
      AND m.deleted_at IS NULL AND m.role='user' AND m.metadata->>'skip_memory' IS DISTINCT FROM 'true'`,
    [source.session_id, job.owner_user_id, source.message_id],
  );
  if (!session) throw new StaleMemoryJob('MEMORY.SESSION_MISSING');
  const identity = source.identity_snapshot;
  if (
    !identity ||
    identity.contextGeneration !== session.memory_context_generation
  )
    throw new StaleMemoryJob('MEMORY.CONTEXT_CHANGED');
  if (
    !explicitBackfill(job) &&
    (!identity.learningEnabled || !session.memory_learning_enabled)
  )
    throw new StaleMemoryJob('MEMORY.SESSION_LEARNING_CHANGED');
}

async function currentSource(
  job: MemoryJobRow,
  db: DbQueryable,
): Promise<CurrentSource> {
  const source = job.source_id
    ? await getCurrentMemorySource(job.source_id, db)
    : null;
  if (
    !source ||
    source.owner_user_id !== job.owner_user_id ||
    source.epoch !== job.epoch ||
    !source.learning_enabled ||
    source.revision !== job.source_revision
  )
    throw new StaleMemoryJob('MEMORY.SOURCE_CHANGED');
  const excluded = await db.query(
    'SELECT 1 FROM memory_exclusions WHERE source_id=$1 AND (quote_start IS NULL OR quote_end IS NULL) LIMIT 1',
    [source.id],
  );
  if (excluded.rows[0]) throw new StaleMemoryJob('MEMORY.EXCLUDED');
  await assertAutomaticMemorySourceCurrent(job, source, db);
  return source;
}

async function supportedItem(
  item: MemoryItemRow,
  db: DbQueryable,
): Promise<boolean> {
  const { rows } = await db.query<{
    source_id: string;
    source_revision: number;
    source_hash: string;
    quote: string;
  }>(
    'SELECT source_id,source_revision,source_hash,quote FROM memory_evidence WHERE item_id=$1 AND revoked_at IS NULL',
    [item.id],
  );
  for (const proof of rows) {
    const source = await getCurrentMemorySource(proof.source_id, db);
    if (
      !source ||
      source.owner_user_id !== item.owner_user_id ||
      source.revision !== proof.source_revision ||
      source.content_hash !== proof.source_hash ||
      source.epoch !== item.epoch ||
      source.source_role === 'assistant' ||
      !source.content.includes(proof.quote) ||
      item.content.normalize('NFKC').trim().replace(/\s+/g, ' ') !==
        proof.quote.normalize('NFKC').trim().replace(/\s+/g, ' ')
    )
      continue;
    const excluded = await db.query(
      'SELECT 1 FROM memory_exclusions WHERE source_id=$1 AND (quote_start IS NULL OR quote_end IS NULL) LIMIT 1',
      [source.id],
    );
    if (!excluded.rows[0]) return true;
  }
  return false;
}

async function activeFacts(
  scope: MemoryRequestScope,
  subjectIds: string[],
  db: DbQueryable,
  limit: number,
): Promise<MemoryItemRow[]> {
  const { rows } = await db.query<MemoryItemRow>(
    `SELECT i.* FROM memory_items i JOIN subjects e ON e.id=i.subject_id
     WHERE i.owner_user_id=$1 AND i.subject_id=ANY($2::text[])
       AND i.status='active' AND i.epoch=$3 AND i.assertion_type<>'inferred'
       AND e.owner_user_id=$1 AND e.deleted_at IS NULL
       AND NOT EXISTS(SELECT 1 FROM memory_exclusions x WHERE x.owner_user_id=$1
         AND (x.subject_id IS NULL OR x.subject_id=i.subject_id)
         AND (x.family_id=i.family_id OR x.content_hash=i.content_hash OR x.fact_key=i.fact_key)
         AND (x.persistent OR i.observed_at<=x.cutoff_at))
     ORDER BY i.observed_at DESC,i.source_sequence DESC,i.id LIMIT $4`,
    [scope.ownerUserId, subjectIds, scope.epoch, limit],
  );
  const supported: MemoryItemRow[] = [];
  for (const item of rows)
    if (!inactiveAutomaticMemory(item) && (await supportedItem(item, db)))
      supported.push(item);
  return supported;
}

async function recoverReservations(job: MemoryJobRow): Promise<void> {
  const { rows } = await getDbPool().query<{
    id: string;
    day: string;
    purpose: string;
    owner_user_id: string;
    reserved_tokens: string;
  }>(
    `SELECT id,day::text,purpose,owner_user_id,reserved_tokens::text FROM memory_calls
     WHERE job_id=$1 AND state='pending' AND lease_token IS DISTINCT FROM $2`,
    [job.id, job.lease_token],
  );
  for (const row of rows) {
    const reservation: MemoryBudgetReservation = {
      id: row.id,
      day: row.day,
      purpose: row.purpose,
      ownerUserId: row.owner_user_id,
      tokens: Number(row.reserved_tokens),
      jobId: job.id,
    };
    await settleMemoryBudget(reservation, {
      purpose: `memory.${job.kind}.recovered`,
      modelConfigId: 'unknown',
      model: 'unknown',
      durationMs: 0,
    });
  }
}

async function budgeted<T extends MemoryModelResult>(
  job: MemoryJobRow,
  policy: MemoryRuntimePolicy,
  purpose: string,
  tokens: number,
  run: (reservationId: string) => Promise<T>,
): Promise<T> {
  const reservationArgs = {
    ownerUserId: job.owner_user_id,
    purpose,
    tokens,
    policy,
    jobId: job.id,
    jobLeaseToken: job.lease_token ?? undefined,
  };
  const reservation = await reserveMemoryBudget(reservationArgs);
  const started = performance.now();
  let result: T;
  try {
    result = await run(reservation.id);
  } catch (error) {
    if (
      error instanceof MemoryModelError &&
      error.code === 'MEMORY.CAPACITY_BUSY'
    ) {
      await releaseUnsentMemoryBudget(reservation);
      throw error;
    }
    await settleMemoryBudget(reservation, {
      purpose,
      modelConfigId:
        error instanceof MemoryModelError
          ? (error.modelConfigId ?? 'unknown')
          : 'unknown',
      model:
        error instanceof MemoryModelError
          ? (error.model ?? 'unknown')
          : 'unknown',
      durationMs: Math.round(performance.now() - started),
      usage: error instanceof MemoryModelError ? error.usage : undefined,
    });
    throw error;
  }
  await settleMemoryBudget(reservation, { purpose, ...result });
  return result;
}

interface Completion {
  state?: 'pending' | 'succeeded' | 'skipped';
  payload?: Record<string, unknown>;
  processedCount?: number;
  totalCount?: number;
  errorCode?: string;
}

async function applyJob(
  job: MemoryJobRow,
  options: MemoryJobOptions,
  needsLearning: boolean,
  apply: (
    db: pg.PoolClient,
    scope: MemoryRequestScope,
  ) => Promise<Completion | void>,
): Promise<void> {
  await withMemoryTransaction(async (db) => {
    const root = await lockMemoryRoot(job.owner_user_id, db);
    await assertLease(job, db, true);
    const policy = await getMemoryRuntimePolicy(db);
    if (!policy.enabled) throw new StaleMemoryJob('MEMORY.DISABLED');
    const source = job.source_id
      ? needsLearning
        ? await currentSource(job, db)
        : await getCurrentMemorySource(job.source_id, db)
      : undefined;
    if (
      job.source_id &&
      (!source ||
        source.owner_user_id !== job.owner_user_id ||
        source.epoch !== job.epoch ||
        source.revision !== job.source_revision)
    )
      throw new StaleMemoryJob('MEMORY.SOURCE_CHANGED');
    const scope = await jobScope(
      job,
      db,
      root,
      needsLearning,
      source?.identity_snapshot,
    );
    options.signal?.throwIfAborted();
    const completion = (await apply(db, scope)) ?? {};
    options.signal?.throwIfAborted();
    const state = completion.state ?? 'succeeded';
    await db.query(
      `UPDATE memory_jobs SET state=$3,lease_token=NULL,lease_until=NULL,
       payload=COALESCE($4::jsonb,payload),processed_count=COALESCE($5,processed_count),
       total_count=COALESCE($6,total_count),error_code=$7,
       attempts=CASE WHEN $3='pending' THEN 0 ELSE attempts END,
       next_attempt_at=clock_timestamp(),updated_at=clock_timestamp()
       WHERE id=$1 AND lease_token=$2 AND state='running'`,
      [
        job.id,
        job.lease_token,
        state,
        completion.payload ? JSON.stringify(completion.payload) : null,
        completion.processedCount ?? null,
        completion.totalCount ?? null,
        completion.errorCode ?? null,
      ],
    );
  });
}

function sourceInput(
  source: CurrentSource,
  scope: MemoryRequestScope,
  content = source.content,
): MemorySourceInput {
  return {
    id: source.id,
    revision: source.revision,
    role: source.source_role,
    content,
    observedAt: isoDate(source.observed_at),
    subjectId: source.subject_id,
    speakerSubjectId: 'self:' + scope.ownerUserId,
    subjectName: source.subject_name,
    subjectKind: source.subject_kind as MemorySourceInput['subjectKind'],
    speakerKind: 'owner',
  };
}

function existingFact(item: MemoryItemRow): MemoryExistingFact {
  return {
    id: item.id,
    subjectId: item.subject_id,
    content: item.content,
    kind: item.kind,
    factKey: item.fact_key ?? undefined,
    observedAt: isoDate(item.observed_at),
  };
}

export function splitMemoryExtractionSource(
  source: MemorySourceInput,
  existing: MemoryExistingFact[],
  policy: MemoryRuntimePolicy,
): string[] {
  const fits = (content: string) =>
    estimateMemoryExtractionInput([{ ...source, content }], existing) <=
    policy.extraction_input_tokens;
  if (fits(source.content)) return [source.content];
  if (
    /(?:假设|假如|如果|要是|倘若|据说|听说|预测|推测|模型|AI\b|[“”「」『』]|(?:没有|并非|未曾|尚未|不曾|从未|不是|计划|打算|准备)[^。！？!?]*[：:])|\b(?:if|suppose|hypothetical|predict|said)\b/i.test(
      source.content,
    )
  )
    throw new MemoryError(
      '来源过长且包含不能安全分离的限定上下文，请手工拆分完整记录。',
      422,
      'MEMORY.SOURCE_TOO_LARGE',
    );
  const paragraphs = source.content.match(/[\s\S]+?(?:\n[ \t]*\n+|$)/g) ?? [];
  const units: string[] = [];
  for (const paragraph of paragraphs) {
    if (fits(paragraph)) {
      units.push(paragraph);
      continue;
    }
    const sentences = Array.from(
      new Intl.Segmenter('zh', { granularity: 'sentence' }).segment(paragraph),
      ({ segment }) => segment,
    );
    for (const sentence of sentences) {
      if (!fits(sentence))
        throw new MemoryError(
          '这段话太长，请分段保存需要记住的内容。',
          422,
          'MEMORY.SOURCE_TOO_LARGE',
        );
      units.push(sentence);
    }
  }
  const batches: string[] = [];
  for (const unit of units) {
    const previous = batches.at(-1);
    if (previous !== undefined && fits(previous + unit))
      batches[batches.length - 1] += unit;
    else batches.push(unit);
  }
  if (!batches.length)
    throw new MemoryError('来源无法安全拆分。', 422, 'MEMORY.SOURCE_TOO_LARGE');
  return batches;
}

async function processExtract(
  job: MemoryJobRow,
  policy: MemoryRuntimePolicy,
  options: MemoryJobOptions,
): Promise<void> {
  const db = getDbPool();
  const source = await currentSource(job, db);
  const scope = await jobScope(
    job,
    db,
    undefined,
    true,
    source.identity_snapshot,
  );
  if (
    source.source_role === 'assistant' ||
    source.subject_kind === 'unresolved'
  )
    throw new StaleMemoryJob('MEMORY.INELIGIBLE_SOURCE');
  if (
    source.source_role === 'user' &&
    memorySourceHasNoStatement(source.content)
  ) {
    await applyJob(job, options, true, async (client) => {
      await client.query(
        'UPDATE memory_sources SET extracted_revision=$2 WHERE id=$1 AND revision=$2',
        [source.id, source.revision],
      );
      return { state: 'succeeded' };
    });
    return;
  }
  await assertMemoryBudgetOpen(policy);
  const supported = await activeFacts(
    scope,
    [scope.subjectId],
    db,
    policy.recall_max_results,
  );
  const existing = supported.map(existingFact);
  const input = sourceInput(
    source,
    scope,
    source.source_role === 'user'
      ? memoryStatementText(source.content)
      : source.content,
  );
  const retained = input.content.trim().replace(/\s+/g, ' ');
  if (
    source.source_role === 'user' &&
    existing.some(
      (x) =>
        x.subjectId === source.subject_id &&
        x.content.trim().replace(/\s+/g, ' ') === retained,
    )
  ) {
    await applyJob(job, options, true, async (client) => {
      await client.query(
        'UPDATE memory_sources SET extracted_revision=$2 WHERE id=$1 AND revision=$2',
        [source.id, source.revision],
      );
      return { state: 'succeeded' };
    });
    return;
  }
  while (
    existing.length &&
    estimateMemoryExtractionInput([{ ...input, content: '' }], existing) >
      policy.extraction_input_tokens / 2
  )
    existing.pop();
  const storedBatches = job.payload.extractionBatches as
    Array<{ start: number; end: number }> | undefined;
  let batches: string[];
  let spans: Array<{ start: number; end: number }>;
  if (storedBatches) {
    if (
      !Array.isArray(storedBatches) ||
      storedBatches.some(
        (span, index) =>
          !Number.isSafeInteger(span.start) ||
          !Number.isSafeInteger(span.end) ||
          span.start !== (index ? storedBatches[index - 1].end : 0) ||
          span.end <= span.start ||
          span.end > source.content.length,
      ) ||
      storedBatches.at(-1)?.end !== source.content.length
    )
      throw new MemoryError(
        '记忆提炼分段进度无效。',
        409,
        'MEMORY.INVALID_CURSOR',
      );
    spans = storedBatches;
    batches = spans.map((span) => input.content.slice(span.start, span.end));
  } else {
    batches = splitMemoryExtractionSource(input, [], policy);
    let start = 0;
    spans = batches.map((content) => {
      const span = { start, end: start + content.length };
      start = span.end;
      return span;
    });
  }
  const cursor = Number(job.payload.extractionCursor ?? 0);
  if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor >= batches.length)
    throw new MemoryError('记忆提炼进度无效。', 409, 'MEMORY.INVALID_CURSOR');
  const batch = { ...input, content: batches[cursor] };
  if (!batch.content.trim()) {
    await applyJob(job, options, true, async (client) => {
      if (cursor + 1 < spans.length)
        return {
          state: 'pending',
          payload: {
            ...job.payload,
            extractionBatches: spans,
            extractionCursor: cursor + 1,
          },
        };
      await client.query(
        'UPDATE memory_sources SET extracted_revision=$2 WHERE id=$1 AND revision=$2',
        [source.id, source.revision],
      );
      return { state: 'succeeded' };
    });
    return;
  }
  while (
    existing.length &&
    estimateMemoryExtractionInput([batch], existing) >
      policy.extraction_input_tokens
  )
    existing.pop();
  if (
    estimateMemoryExtractionInput([batch], existing) >
    policy.extraction_input_tokens
  )
    throw new MemoryError(
      '这段话太长，请分段保存需要记住的内容。',
      422,
      'MEMORY.SOURCE_TOO_LARGE',
    );
  const result = await budgeted(
    job,
    policy,
    'memory.extract',
    estimateMemoryExtractionInput([batch], existing) +
      policy.extraction_output_tokens,
    (reservationId) =>
      (options.processors?.extract ?? extractMemoryCandidates)({
        sources: [batch],
        existing,
        policy,
        signal: options.signal,
        runner: options.modelOptions?.runner,
        attemptId:
          options.modelOptions?.runner || options.modelOptions?.resolveModel
            ? undefined
            : reservationId,
        resolveModel: options.modelOptions?.resolveModel,
      }),
  );
  await applyJob(job, options, true, async (client, currentScope) => {
    const actualSource = await currentSource(job, client);
    if (
      actualSource.content_hash !== source.content_hash ||
      actualSource.content !== source.content
    )
      throw new StaleMemoryJob('MEMORY.SOURCE_CHANGED');
    for (const candidate of result.candidates) {
      if (
        candidate.sourceId !== source.id ||
        candidate.content !== candidate.quote ||
        !batch.content.includes(candidate.quote)
      )
        throw new MemoryError(
          '记忆模型返回了无效的证据绑定。',
          422,
          'MEMORY.INVALID_EVIDENCE',
        );
      try {
        if (
          source.source_role === 'user' &&
          !durableMemoryStatement(candidate.quote)
        )
          continue;
        await insertMemoryItem(client, {
          scope: currentScope,
          subjectId: candidate.subjectId,
          content: candidate.content,
          kind: candidate.kind,
          factKey: candidate.factKey,
          searchTerms: candidate.searchTerms,
          assertionType: candidate.assertionType,
          origin: 'automatic',
          source: actualSource,
          quote: candidate.quote,
          validFrom: candidate.validFrom,
          validTo: candidate.validTo,
          supersedesId: candidate.supersedesId,
        });
      } catch (error) {
        if (
          error instanceof MemoryError &&
          [
            'MEMORY.EXCLUDED',
            'MEMORY.STALE_SOURCE',
            'MEMORY.FACT_CONFLICT',
          ].includes(error.code)
        )
          continue;
        throw error;
      }
    }
    const done = cursor + 1 === batches.length;
    if (done)
      await client.query(
        'UPDATE memory_sources SET extracted_revision=$2 WHERE id=$1 AND revision=$2',
        [source.id, source.revision],
      );
    const rejected = {
      ...(job.payload.rejectedCandidates as Record<string, number> | undefined),
    };
    for (const [code, count] of Object.entries(result.rejected ?? {}))
      rejected[code] = (rejected[code] ?? 0) + count;
    return {
      state: done ? 'succeeded' : 'pending',
      payload: {
        ...job.payload,
        extractionBatches: spans,
        extractionCursor: cursor + 1,
        ...(Object.keys(rejected).length
          ? { rejectedCandidates: rejected }
          : {}),
      },
      processedCount: cursor + 1,
      totalCount: batches.length,
    };
  });
}

export interface MemoryBackfillInput {
  session_ids?: string[];
  from?: string;
  to?: string;
}

function backfillInput(value: MemoryBackfillInput): MemoryBackfillInput {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new MemoryError('回填条件格式无效。');
  if (
    value.session_ids !== undefined &&
    (!Array.isArray(value.session_ids) ||
      !value.session_ids.length ||
      value.session_ids.length > 1000 ||
      value.session_ids.some(
        (id) => typeof id !== 'string' || !id || id.length > 200,
      ))
  )
    throw new MemoryError('回填会话列表无效。');
  for (const date of [value.from, value.to])
    if (date !== undefined && !isMemoryIsoInstant(date))
      throw new MemoryError('回填时间范围无效。');
  if (value.from && value.to && Date.parse(value.from) > Date.parse(value.to))
    throw new MemoryError('回填开始时间不能晚于结束时间。');
  return {
    ...(value.session_ids
      ? { session_ids: [...new Set(value.session_ids)].sort() }
      : {}),
    ...(value.from ? { from: new Date(value.from).toISOString() } : {}),
    ...(value.to ? { to: new Date(value.to).toISOString() } : {}),
  };
}

function dto(job: MemoryJobRow): MemoryJobDto {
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

export async function startMemoryBackfill(
  ownerUserId: string,
  input: MemoryBackfillInput = {},
): Promise<MemoryJobDto> {
  const filter = backfillInput(input);
  return withMemoryTransaction(async (db) => {
    const root = await ensureOwnerMemoryScope(ownerUserId, db);
    const locked = await lockMemoryRoot(root.owner_user_id, db);
    if (!locked.learning_enabled)
      throw new MemoryError(
        '请先开启自动学习，再回填历史记录。',
        409,
        'MEMORY.LEARNING_DISABLED',
      );
    const policy = await getMemoryRuntimePolicy(db);
    if (!policy.enabled)
      throw new MemoryError('记忆功能已停用。', 409, 'MEMORY.DISABLED');
    if (filter.session_ids) {
      const sessions = await db.query<{ id: string }>(
        `SELECT id FROM chat_sessions WHERE user_id=$1 AND deleted_at IS NULL AND NOT temporary AND id=ANY($2::text[])`,
        [ownerUserId, filter.session_ids],
      );
      if (sessions.rows.length !== filter.session_ids.length)
        throw new MemoryError(
          '部分会话不存在或无权访问。',
          403,
          'MEMORY.SESSION_DENIED',
        );
    }
    const scope = await jobScope(
      {
        owner_user_id: ownerUserId,
        subject_id: `self:${ownerUserId}`,
        epoch: locked.epoch,
      } as MemoryJobRow,
      db,
      locked,
      true,
    );
    const active = await db.query<MemoryJobRow>(
      `SELECT * FROM memory_jobs WHERE owner_user_id=$1 AND kind='backfill' AND epoch=$2
       AND state IN ('pending','running','paused') AND payload->'filter'=$3::jsonb ORDER BY created_at LIMIT 1`,
      [root.owner_user_id, locked.epoch, JSON.stringify(filter)],
    );
    if (active.rows[0]) return dto(active.rows[0]);
    const clock = await db.query<{ cutoff: string }>(
      'SELECT clock_timestamp()::text AS cutoff',
    );
    const key = `backfill:${root.owner_user_id}:${locked.epoch}:${memoryHash(JSON.stringify(filter))}:${randomUUID()}`;
    const id = await queueMemoryJob(db, {
      scope,
      kind: 'backfill',
      eventType: 'manual_backfill',
      key,
      payload: { filter, cutoff: clock.rows[0].cutoff, cursor: null },
    });
    const { rows } = await db.query<MemoryJobRow>(
      'SELECT * FROM memory_jobs WHERE id=$1',
      [id],
    );
    return dto(rows[0]);
  });
}

interface BackfillMessage {
  id: string;
  session_id: string;
  content: string;
  cursor_at: string;
  admitted_scope: MemoryRequestScope;
  admitted_request_id: string;
}

async function processBackfill(
  job: MemoryJobRow,
  policy: MemoryRuntimePolicy,
  options: MemoryJobOptions,
): Promise<void> {
  await jobScope(job, getDbPool(), undefined, true);
  const filter = backfillInput(
    (job.payload.filter ?? {}) as MemoryBackfillInput,
  );
  const cursor = job.payload.cursor as {
    at: string;
    id: string;
  } | null;
  if (
    cursor &&
    (typeof cursor.at !== 'string' ||
      !cursor.at ||
      cursor.at.length > 100 ||
      typeof cursor.id !== 'string')
  )
    throw new MemoryError('历史回填进度无效。', 409, 'MEMORY.INVALID_CURSOR');
  const root = await readMemoryRoot(job.owner_user_id);
  const cutoff = job.payload.cutoff;
  if (typeof cutoff !== 'string' || !cutoff || cutoff.length > 100)
    throw new MemoryError(
      '历史回填截止时间无效。',
      409,
      'MEMORY.INVALID_CURSOR',
    );
  const { rows } = await getDbPool().query<BackfillMessage>(
    `SELECT m.id,m.session_id,m.content,m.timestamp::text AS cursor_at,r.memory_scope AS admitted_scope,r.request_id AS admitted_request_id
     FROM messages m JOIN chat_sessions s ON s.id=m.session_id AND s.user_id=m.user_id
     JOIN turns r ON r.user_message_id=m.id AND r.owner_user_id=s.user_id AND r.session_id=s.id
     WHERE s.user_id=$1 AND s.deleted_at IS NULL AND NOT s.temporary AND m.deleted_at IS NULL AND m.content<>''
       AND m.role='user' AND m.metadata->>'skip_memory' IS DISTINCT FROM 'true' AND m.metadata->>'interactive_answer' IS DISTINCT FROM 'true'
       AND r.memory_scope->>'ownerUserId'=$1 AND r.memory_scope->>'contextGeneration'=s.memory_context_generation::text
       AND ($2::text[] IS NULL OR s.id=ANY($2::text[]))
       AND m.timestamp>=COALESCE($3::timestamptz,'-infinity') AND m.timestamp<=LEAST(COALESCE($4::timestamptz,'infinity'),$5::timestamptz)
       AND ($6::timestamptz IS NULL OR (m.timestamp,m.id)>($6::timestamptz,$7::text))
       AND ($8::timestamptz IS NULL OR m.timestamp>$8)
     ORDER BY m.timestamp,m.id LIMIT $9`,
    [
      job.owner_user_id,
      filter.session_ids ?? null,
      filter.from ?? null,
      filter.to ?? null,
      cutoff,
      cursor?.at ?? null,
      cursor?.id ?? null,
      root.cleared_at ?? null,
      policy.backfill_batch_size,
    ],
  );
  await applyJob(job, options, true, async (db) => {
    for (const message of rows) {
      options.signal?.throwIfAborted();
      if (memorySourceHasNoStatement(message.content)) continue;
      const messageScope = {
        ...message.admitted_scope,
        learningEnabled: true,
        profileEnabled: false,
      };
      if (
        messageScope.epoch !== job.epoch ||
        messageScope.ownerUserId !== job.owner_user_id
      )
        continue;
      await assertMemorySubject(messageScope, messageScope.subjectId, db);
      const prior = await db.query<{ id: string }>(
        "SELECT id FROM memory_sources WHERE owner_user_id=$1 AND source_kind='message' AND source_ref=$2 ORDER BY revision DESC LIMIT 1",
        [job.owner_user_id, message.id],
      );
      if (prior.rows[0]) {
        try {
          await reauthorizeMemorySourceForBackfill(db, {
            scope: messageScope,
            sourceId: prior.rows[0].id,
            backfillJobId: job.id,
            requestId: message.admitted_request_id ?? undefined,
          });
        } catch (error) {
          if (
            error instanceof MemoryError &&
            ['MEMORY.BINDING_CHANGED', 'MEMORY.SUBJECT_INACTIVE'].includes(
              error.code,
            )
          )
            continue;
          throw error;
        }
        continue;
      }
      await captureMemorySource(db, {
        scope: messageScope,
        requestId: message.admitted_request_id,
        messageId: message.id,
        sessionId: message.session_id,
        content: message.content,
        observedAt: message.cursor_at,
        backfillJobId: job.id,
      });
    }
    const last = rows.at(-1);
    const done = rows.length < policy.backfill_batch_size;
    return {
      state: done ? 'succeeded' : 'pending',
      payload: {
        ...job.payload,
        cursor: last
          ? {
              at: last.cursor_at,
              id: last.id,
            }
          : cursor,
      },
      processedCount: job.processed_count + rows.length,
      ...(done ? { totalCount: job.processed_count + rows.length } : {}),
    };
  });
}

function errorCode(error: unknown): string {
  return error instanceof MemoryError || error instanceof MemoryModelError
    ? error.code
    : 'MEMORY.UNEXPECTED';
}

async function failJob(
  job: MemoryJobRow,
  policy: MemoryRuntimePolicy,
  error: unknown,
): Promise<void> {
  const code = errorCode(error);
  const stale =
    error instanceof StaleMemoryJob ||
    (error instanceof MemoryError &&
      [
        'MEMORY.REVOKED',
        'MEMORY.SUBJECT_INACTIVE',
        'MEMORY.SCOPE_MISSING',
        'MEMORY.SOURCE_CHANGED',
        'MEMORY.EXCLUDED',
      ].includes(code));
  const configuration =
    /(?:NOT_CONFIGURED|UNSUPPORTED|INVALID_POLICY|SOURCE_TOO_LARGE|INVALID_CURSOR|INVALID_EVIDENCE)/.test(
      code,
    );
  const budget = code === 'MEMORY.BUDGET_EXHAUSTED';
  const busy = code === 'MEMORY.CAPACITY_BUSY';
  const retry =
    !stale &&
    !configuration &&
    (budget || busy || job.attempts < policy.max_attempts);
  const delay = busy
    ? 5000
    : budget
      ? Date.parse(
          `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T00:00:00Z`,
        ) - Date.now()
      : Math.min(60_000, 1000 * 2 ** Math.max(0, job.attempts - 1));
  await getDbPool().query(
    `UPDATE memory_jobs SET state=$3,error_code=$4,lease_token=NULL,lease_until=NULL,
     next_attempt_at=clock_timestamp()+$5::int*interval '1 millisecond',
     attempts=CASE WHEN $6::boolean THEN GREATEST(0,attempts-1) ELSE attempts END,updated_at=clock_timestamp()
     WHERE id=$1 AND lease_token=$2 AND state='running'`,
    [
      job.id,
      job.lease_token,
      stale ? 'skipped' : retry ? 'pending' : 'failed',
      code,
      delay,
      budget || busy,
    ],
  );
}

export async function processMemoryJob(
  job: MemoryJobRow,
  policy: MemoryRuntimePolicy,
  options: MemoryJobOptions = {},
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), policy.job_timeout_ms);
  const signal = options.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal;
  const bounded = { ...options, signal };
  const work = async () => {
    if (!policy.enabled) throw new StaleMemoryJob('MEMORY.DISABLED');
    await assertLease(job, getDbPool());
    signal.throwIfAborted();
    await recoverReservations(job);
    signal.throwIfAborted();
    switch (job.kind) {
      case 'extract':
        await processExtract(job, policy, bounded);
        break;
      case 'backfill':
        await processBackfill(job, policy, bounded);
        break;
    }
  };
  let onAbort = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () =>
      reject(
        new MemoryModelError(
          options.signal?.aborted
            ? 'MEMORY_MODEL_CANCELLED'
            : 'MEMORY_MODEL_TIMEOUT',
          '记忆后台任务已取消或超时。',
        ),
      );
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    await Promise.race([work(), aborted]);
  } catch (error) {
    const outcome =
      signal.aborted && !(error instanceof MemoryModelError)
        ? new MemoryModelError(
            options.signal?.aborted
              ? 'MEMORY_MODEL_CANCELLED'
              : 'MEMORY_MODEL_TIMEOUT',
            '记忆后台任务已取消或超时。',
          )
        : error;
    await failJob(job, policy, outcome);
    if (
      !(outcome instanceof MemoryError) &&
      !(outcome instanceof MemoryModelError)
    )
      throw outcome;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
    controller.abort();
  }
}

export async function changeMemoryJobState(
  ownerUserId: string,
  jobId: string,
  action: 'pause' | 'resume',
): Promise<MemoryJobDto> {
  if (action !== 'pause' && action !== 'resume')
    throw new MemoryError('记忆任务操作无效。');
  return withMemoryTransaction(async (db) => {
    const found = await db.query<MemoryJobRow>(
      'SELECT * FROM memory_jobs WHERE id=$1 AND owner_user_id=$2',
      [jobId, ownerUserId],
    );
    if (!found.rows[0])
      throw new MemoryError('记忆任务不存在。', 404, 'MEMORY.JOB_MISSING');
    const job = found.rows[0];
    await lockMemoryRoot(job.owner_user_id, db);
    const { rows } = await db.query<MemoryJobRow>(
      'SELECT * FROM memory_jobs WHERE id=$1 AND owner_user_id=$2 FOR UPDATE',
      [jobId, ownerUserId],
    );
    const current = rows[0];
    if (
      action === 'pause' &&
      (current.state === 'pending' || current.state === 'running')
    ) {
      const changed = await db.query<MemoryJobRow>(
        "UPDATE memory_jobs SET state='paused',lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE id=$1 RETURNING *",
        [jobId],
      );
      return dto(changed.rows[0]);
    }
    if (action === 'resume' && current.state === 'paused') {
      await jobScope(current, db, undefined, true);
      const changed = await db.query<MemoryJobRow>(
        "UPDATE memory_jobs SET state='pending',attempts=0,next_attempt_at=clock_timestamp(),error_code=NULL,updated_at=clock_timestamp() WHERE id=$1 RETURNING *",
        [jobId],
      );
      return dto(changed.rows[0]);
    }
    return dto(current);
  });
}

export async function retryMemoryJob(jobId: string): Promise<MemoryJobDto> {
  return withMemoryTransaction(async (db) => {
    const found = await db.query<MemoryJobRow>(
      'SELECT * FROM memory_jobs WHERE id=$1',
      [jobId],
    );
    if (!found.rows[0])
      throw new MemoryError('记忆任务不存在。', 404, 'MEMORY.JOB_MISSING');
    await lockMemoryRoot(found.rows[0].owner_user_id, db);
    const { rows } = await db.query<MemoryJobRow>(
      'SELECT * FROM memory_jobs WHERE id=$1 FOR UPDATE',
      [jobId],
    );
    const job = rows[0];
    if (!['failed', 'skipped'].includes(job.state)) return dto(job);
    await jobScope(job, db, undefined, true);
    const changed = await db.query<MemoryJobRow>(
      "UPDATE memory_jobs SET state='pending',attempts=0,error_code=NULL,next_attempt_at=clock_timestamp(),lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE id=$1 RETURNING *",
      [jobId],
    );
    return dto(changed.rows[0]);
  });
}

const RETENTION_BATCH = 1000;

const RETENTION = [
  `DELETE FROM memory_jobs WHERE id IN(SELECT id FROM memory_jobs WHERE state IN ('succeeded','skipped','cancelled')
     AND updated_at<clock_timestamp()-interval '7 days' LIMIT $1)`,
  `DELETE FROM memory_jobs WHERE id IN(SELECT id FROM memory_jobs WHERE state='failed'
     AND updated_at<clock_timestamp()-interval '30 days' LIMIT $1)`,
  `DELETE FROM memory_calls WHERE id IN(SELECT id FROM memory_calls
     WHERE state='settled' AND settled_at<clock_timestamp()-interval '90 days' LIMIT $1)`,
  `DELETE FROM memory_tool_results WHERE (request_id,tool_call_id) IN(SELECT request_id,tool_call_id FROM memory_tool_results
     WHERE created_at<clock_timestamp()-interval '7 days' LIMIT $1)`,
  `DELETE FROM memory_index_entries WHERE id IN(SELECT x.id FROM memory_index_entries x
     JOIN memory_sources s ON s.id=x.object_id
     WHERE x.object_kind='source' AND x.observed_at<clock_timestamp()-interval '90 days'
       AND s.extracted_revision>=s.revision LIMIT $1)`,
];

export async function pruneMemoryRetention(
  options: { signal?: AbortSignal } = {},
  db: DbQueryable = getDbPool(),
): Promise<number> {
  let total = 0;
  for (const sql of RETENTION)
    for (;;) {
      options.signal?.throwIfAborted();
      const { rowCount } = await db.query(sql, [RETENTION_BATCH]);
      total += rowCount ?? 0;
      if ((rowCount ?? 0) < RETENTION_BATCH) break;
    }
  return total;
}

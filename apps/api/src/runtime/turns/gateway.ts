import type { TurnHost, LlmRuntimeSnapshot } from '@fateclaw/contracts/agent';
import { MAX_OVERDRAFT_COINS } from '#infrastructure/config';
import { getDbPool } from '#infrastructure/db-pool';
import {
  assertMemoryBindingCurrent,
  lockMemoryRoot,
} from '#modules/memory/repository';
import { isMemoryPiContextCurrent } from '#modules/memory/pi-contexts';
import { resolveUserLlmRuntime } from '#modules/system/system-config';
import { lockTurnBudget } from './admit.js';
import { transaction } from '#infrastructure/transaction';
import { checkCapacity } from '#modules/billing/model-attempts';
import type { SharedTurn } from './queue.js';

import { TurnRejected } from './failures.js';
export { TurnRejected } from './failures.js';
export async function loadRuntime(
  row: SharedTurn,
): Promise<LlmRuntimeSnapshot> {
  const current = await resolveUserLlmRuntime(row.owner_user_id);
  const nodes = (row.runtime.poolNodes ?? []).flatMap((node) => {
    const found = current.poolNodes?.find(
      (x) =>
        x.modelConfigId === node.modelConfigId &&
        x.revision === node.revision &&
        x.piApi === node.piApi &&
        x.authMode === node.authMode &&
        x.model === node.model &&
        (x.baseUrl ?? '') === (node.baseUrl ?? ''),
    );
    return found
      ? [
          {
            ...node,
            apiKey: found.apiKey,
            contextWindowTokens:
              found.contextWindowTokens ?? node.contextWindowTokens,
            maxOutputTokens: found.maxOutputTokens ?? node.maxOutputTokens,
          },
        ]
      : [];
  });
  if (
    !nodes.length ||
    row.runtime.source !== 'official' ||
    row.runtime.billingMode !== 'metered'
  )
    throw new TurnRejected('withdrawn');
  const first = nodes[0];
  return {
    ...row.runtime,
    model: first.model,
    authMode: first.authMode,
    baseUrl: first.baseUrl,
    piApi: first.piApi,
    apiKey: first.apiKey,
    poolNodes: nodes,
    usageRequestId: row.request_id,
  };
}

export async function beginAttempt(
  row: SharedTurn,
  options: Parameters<TurnHost['beforeModel']>[0],
) {
  const { attemptId, node, skillIds, estimatedInput, maxOutput } = options;
  const scope = row.memory_scope!;
  const price = row.runtime;
  // Monetary exposure is intentionally independent from the eligibility estimate.
  const reserveInput = Math.max(estimatedInput, options.reserveInput ?? 0);
  if (
    !Number.isSafeInteger(reserveInput) ||
    !Number.isSafeInteger(estimatedInput) ||
    estimatedInput < 0 ||
    !Number.isSafeInteger(maxOutput)
  )
    throw new TurnRejected('model_parameters');
  let cap =
    Math.ceil(
      (reserveInput * (price.inputTokenPricePerMillionCoins ?? 0) +
        maxOutput * (price.outputTokenPricePerMillionCoins ?? 0)) /
        10000,
    ) / 100;
  if (!Number.isFinite(cap) || cap <= 0 || maxOutput < 1)
    throw new TurnRejected('model_parameters');
  if (
    estimatedInput + maxOutput >
    (node.contextWindowTokens ?? price.contextWindowTokens ?? 128000)
  )
    throw new TurnRejected('context_limit');
  return transaction(async (db) => {
    const { wallet, held } = await lockTurnBudget(db, row.owner_user_id);
    const root = await lockMemoryRoot(scope.scopeId, db);
    await assertMemoryBindingCurrent(scope, db);
    if (
      root.epoch !== scope.epoch ||
      root.owner_user_id !== row.owner_user_id ||
      (scope.recallEnabled &&
        (!root.recall_enabled ||
          (scope.settingsRevision !== undefined &&
            root.revision !== scope.settingsRevision))) ||
      !(await isMemoryPiContextCurrent(
        {
          sessionId: row.session_id,
          audience: scope.contextAudience ?? '',
          generation: scope.contextGeneration,
        },
        db,
      ))
    )
      throw new TurnRejected('withdrawn');
    if (skillIds.length) {
      const allowed = await db.query(
        `SELECT p.skill_id FROM platform_skill_releases p JOIN user_custom_skills s ON s.id=p.skill_id
      JOIN agent_requests a ON a.request_id=$1 AND a.input->'capabilities'->'skills' @>
       jsonb_build_array(jsonb_build_object('id',p.skill_id,'generation',p.generation))
      WHERE p.skill_id=ANY($2::text[]) AND s.deleted_at IS NULL AND s.install_status='installed'
       AND NOT EXISTS(SELECT 1 FROM platform_skill_trash t WHERE t.skill_id=p.skill_id)
       ORDER BY p.skill_id FOR SHARE OF s,p`,
        [row.request_id, skillIds],
      );
      if (allowed.rowCount !== skillIds.length)
        throw new TurnRejected('withdrawn');
    }
    const active = await db.query(
      `SELECT 1 FROM agent_requests a JOIN chat_sessions c ON c.id=a.session_id AND c.user_id=a.owner_user_id
    WHERE a.request_id=$1 AND a.execution_id=$2 AND a.execution_epoch=$3 AND a.state='running'
    AND a.lease_until>clock_timestamp() AND a.deadline_at>clock_timestamp() AND a.cancel_requested_at IS NULL
    AND c.deleted_at IS NULL AND (NOT $4::boolean OR EXISTS(SELECT 1 FROM memory_control WHERE id='default' AND enabled AND ($5::int IS NULL OR revision=$5))) FOR UPDATE OF a`,
      [
        row.request_id,
        row.execution_id,
        row.execution_epoch,
        scope.recallEnabled,
        scope.controlRevision ?? null,
      ],
    );
    if (!active.rowCount) throw new TurnRejected('withdrawn');
    let approvedOutput = maxOutput;
    const limit = row.input.maxChargeCoins;
    if (limit !== undefined) {
      const {
        rows: [current],
      } = await db.query(
        'SELECT held FROM turn_commitments WHERE request_id=$1 AND user_id=$2 FOR UPDATE',
        [row.request_id, row.owner_user_id],
      );
      if (!current) throw new TurnRejected('withdrawn');
      // One cent = 10,000 token × credits/million units. Bound every
      // model call, counting earlier actual receipts and in-flight calls.
      const remaining =
        Math.round(limit * 100) - Math.round(Number(current.held) * 100);
      const inputCost =
        reserveInput * (price.inputTokenPricePerMillionCoins ?? 0);
      const outputRate = price.outputTokenPricePerMillionCoins ?? 0;
      const available = remaining * 10000 - inputCost;
      if (outputRate > 0)
        approvedOutput = Math.min(
          maxOutput,
          Math.floor(available / outputRate),
        );
      if (
        !Number.isFinite(available) ||
        available < 0 ||
        approvedOutput < 1 ||
        remaining <= 0
      )
        throw new TurnRejected('charge_limit');
      cap = Math.ceil((inputCost + approvedOutput * outputRate) / 10000) / 100;
      if (Math.round(cap * 100) > remaining)
        throw new TurnRejected('charge_limit');
    }
    const capacity = await checkCapacity(db, node, 'chat');
    if (capacity === 'missing') throw new TurnRejected('withdrawn');
    if (capacity === 'busy') return 'busy' as const;
    if (
      Math.round((cap + held) * 100) >
      Math.round((wallet.availableCoins + MAX_OVERDRAFT_COINS) * 100)
    )
      throw new TurnRejected('insufficient_balance');
    const reserved = await db.query(
      'UPDATE turn_commitments SET held=held+$2,updated_at=now() WHERE request_id=$1 AND user_id=$3',
      [row.request_id, cap, row.owner_user_id],
    );
    if (!reserved.rowCount) throw new TurnRejected('withdrawn');
    await db.query(
      `INSERT INTO provider_usage(id,model_id,request_id,purpose,input_tokens,output_tokens,usage_known,attempt_status,model_revision,execution_epoch,max_cost,estimated_input)
    VALUES($1,$2,$3,'chat',0,0,false,'dispatching',$4,$5,$6,$7)`,
      [
        attemptId,
        node.modelConfigId,
        row.request_id,
        node.revision,
        row.execution_epoch,
        cap,
        estimatedInput,
      ],
    );
    await db.query(
      `UPDATE agent_requests SET first_attempt_at=coalesce(first_attempt_at,clock_timestamp()) WHERE request_id=$1`,
      [row.request_id],
    );
    if (approvedOutput !== maxOutput) return { maxOutput: approvedOutput };
  });
}

export async function finishAttempt(
  row: SharedTurn,
  data: Parameters<TurnHost['afterModel']>[0],
) {
  const { attemptId, outcome, input, output, known, firstContentMs } = data;
  const {
    inputTokenPricePerMillionCoins: inPrice,
    outputTokenPricePerMillionCoins: outPrice,
  } = row.runtime;
  const actual =
    known && outcome !== 'failure'
      ? Math.ceil((input * (inPrice ?? 0) + output * (outPrice ?? 0)) / 10000) /
        100
      : 0;
  await getDbPool().query(
    `WITH receipt AS (
   UPDATE provider_usage SET attempt_status=$4,input_tokens=$5,output_tokens=$6,usage_known=$7,finished_at=clock_timestamp(),
    first_content_ms=$8,failure_code=$10,cache_read_tokens=$11,estimated_output=$12 WHERE id=$1 AND request_id=$2 AND execution_epoch=$3 AND attempt_status IN('dispatching','unknown')
   RETURNING max_cost
 ) UPDATE turn_commitments SET held=greatest(0,held-receipt.max_cost+$9::numeric),updated_at=now()
  FROM receipt WHERE request_id=$2`,
    [
      attemptId,
      row.request_id,
      row.execution_epoch,
      outcome,
      input,
      output,
      known,
      firstContentMs ?? null,
      actual,
      data.failureCode ?? null,
      data.cacheRead ?? null,
      data.estimatedOutput ?? null,
    ],
  );
}

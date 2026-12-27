import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MemoryRuntimeStatusDto } from '@fateclaw/contracts/memory';
import { MEMORY_POLICY_INTEGER_MAX } from '@fateclaw/contracts/memory';

import { getDbPool } from '#infrastructure/db-pool';
import {
  getMemoryRuntimePolicy,
  saveMemoryRuntimePolicy,
} from '#modules/memory/policy';
import { memoryStatus } from '#modules/memory/service';
import { retryMemoryJob } from '#modules/memory/jobs';
import { registerMemoryHttpErrors } from './memory-routes.js';

const empty = z.strictObject({});
const identifier = z.string().trim().min(1).max(256);
const positive = z.number().int().positive().max(MEMORY_POLICY_INTEGER_MAX);
const policySchema = z.strictObject({
  enabled: z.boolean(),
  revision: positive,
});

// Register inside adminRoutes to inherit owner authentication and scope checks.
export async function adminMemoryRoutes(app: FastifyInstance): Promise<void> {
  registerMemoryHttpErrors(app);
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('Vary', 'X-Admin-Key');
  });
  app.get('/memory', async (request): Promise<MemoryRuntimeStatusDto> => {
    empty.parse(request.query);
    const [policy, status, usage, quality] = await Promise.all([
      getMemoryRuntimePolicy(),
      memoryStatus(),
      getDbPool().query<{
        purpose: string;
        calls: string;
        input_tokens: string;
        output_tokens: string;
      }>(
        `SELECT purpose,count(*)::text AS calls,COALESCE(sum(input_tokens),0)::text AS input_tokens,
         COALESCE(sum(output_tokens),0)::text AS output_tokens FROM memory_usage
         WHERE created_at >= $1::timestamptz GROUP BY purpose ORDER BY purpose`,
        [`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`],
      ),
      getDbPool().query(`SELECT
      (SELECT count(*)::int FROM memory_sources WHERE source_role='user' AND learning_enabled AND created_at>=now()-interval '30 days') AS considered,
      (SELECT count(*)::int FROM memory_usage WHERE created_at>=now()-interval '30 days') AS attempts,
      (SELECT coalesce(sum(input_tokens+output_tokens),0)::bigint::float8 FROM memory_usage WHERE usage_known AND created_at>=now()-interval '30 days') AS tokens,
      count(*) FILTER(WHERE origin='automatic' AND status='active' AND created_at>=now()-interval '30 days')::int acquired,
      count(*) FILTER(WHERE status='active' AND kind='fact')::int profile,
      count(*) FILTER(WHERE status='active' AND kind='preference')::int preference,
      count(*) FILTER(WHERE status='active' AND kind NOT IN ('fact','preference'))::int experience,
      count(*) FILTER(WHERE status='active' AND last_recalled_at>=now()-interval '30 days')::int recalled,
      count(*) FILTER(WHERE status='superseded' AND updated_at>=now()-interval '30 days')::int corrected,
      count(*) FILTER(WHERE status='forgotten' AND updated_at>=now()-interval '30 days')::int forgotten FROM memory_items`),
    ]);
    return {
      quality: quality.rows[0],
      pending_jobs: status.pending_jobs,
      failed_jobs: status.failed_jobs,
      active_items: status.active_items,
      by_origin: status.by_origin,
      recent_jobs: status.recent_jobs.filter((j) => j.state === 'failed'),
      policy: { enabled: policy.enabled, revision: policy.revision },
      usage_today: usage.rows.map((row) => ({
        purpose: row.purpose,
        calls: Number(row.calls),
        input_tokens: Number(row.input_tokens),
        output_tokens: Number(row.output_tokens),
      })),
    };
  });
  app.put('/memory/policy', async (request) => {
    empty.parse(request.query);
    const policy = policySchema.parse(request.body);
    return saveMemoryRuntimePolicy(
      policy,
      request.adminPrincipal?.role ?? 'owner',
    );
  });
  app.post('/memory/jobs/:id/retry', async (request) => {
    empty.parse(request.query);
    empty.parse(request.body === undefined ? {} : request.body);
    return retryMemoryJob(
      z.strictObject({ id: identifier }).parse(request.params).id,
    );
  });
}

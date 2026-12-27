import {
  releaseOverview,
  previewRelease,
  publishRelease,
} from '#modules/agent/site-release';
import { replayReading } from '#modules/agent/replay';
import { CHART_TITLES } from '@fateclaw/contracts/agent';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { agentProfile } from '#modules/agent/capabilities';
import {
  configureSkill,
  previewReading,
  saveProfile,
  skillActivity,
} from '#modules/agent/owner-service';
import {
  costExceptions,
  costFilters,
  submitCostEvidence,
  withdrawEvidence,
} from '#modules/billing/cost-evidence';
import { estimatedCost } from '#modules/billing/public-estimates';
import { costReport, setRate } from '#modules/billing/provider-costs';
import { rollBackRelease } from '#infrastructure/repositories/platform-skills-repository';
import { getDbPool } from '#infrastructure/db-pool';

const text = z.string().trim().min(1).max(4000);
const version = z.number().int().positive().max(2147483646);
const profile = z.strictObject({
  identity: text,
  instructions: text,
  style: text,
  tools: text,
  interpretation: text,
  revision: version,
});
const rate = z.number().finite().min(0).max(100000000);
type ById = { Params: { id: string } };
export async function adminAgentRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (_, reply) => {
    reply.header('Cache-Control', 'private, no-store');
  });
  app.get('/site-releases', async () => releaseOverview());
  app.post('/site-releases/preview', async (req) => previewRelease(req.body));
  app.post('/site-releases/publish', async (req) => publishRelease(req.body));
  app.get('/agent', async () => {
    const { rows } = await getDbPool().query(
      'SELECT revision,profile,created_at FROM agent_profiles ORDER BY revision DESC LIMIT 20',
    );
    return {
      current: agentProfile(rows[0]),
      history: rows.map((row) => ({
        profile: agentProfile(row),
        created: row.created_at,
      })),
    };
  });
  app.put('/agent', async (req, reply) => {
    const input = profile.parse(req.body);
    const saved = await saveProfile(input);
    return saved ?? reply.code(409).send({ error: '设置已更新，请刷新后核对' });
  });
  app.get<ById>(
    '/skills/custom/:id/activity',
    async (req, reply) =>
      (await skillActivity(req.params.id)) ??
      reply.code(404).send({ error: '找不到技能' }),
  );
  app.put<ById>('/skills/custom/:id/routing', async (req, reply) => {
    const { scope, priority, revision, chart, aliases, isDefault } = z
      .strictObject({
        scope: z.string().trim().max(350),
        chart: z
          .string()
          .refine((x) => !x || Object.hasOwn(CHART_TITLES, x))
          .optional(),
        aliases: z.array(z.string().trim().min(2).max(48)).max(12).optional(),
        isDefault: z.boolean().optional(),
        priority: z.number().int().min(0).max(100),
        revision: version.or(z.literal(0)),
      })
      .parse(req.body);
    if (isDefault && !chart)
      return reply.code(400).send({ error: '请选择对应的盘种' });
    return (
      (await configureSkill(
        req.params.id,
        scope,
        priority,
        revision,
        chart === undefined
          ? undefined
          : {
              chart,
              aliases: Array.from(new Set(aliases ?? [])),
              isDefault: !!isDefault,
            },
      )) ?? reply.code(409).send({ error: '技能配置已更新，请刷新后重试' })
    );
  });
  app.post<ById>('/skills/custom/:id/rollback', async (req, reply) => {
    const { revision, expected } = z
      .strictObject({ revision: text, expected: text })
      .parse(req.body);
    const result = await rollBackRelease(req.params.id, revision, expected);
    return result === 'released'
      ? { success: true }
      : reply.code(409).send({ error: '使用中的版本已变化，请刷新后重试' });
  });
  app.post<ById>('/skills/custom/:id/preview', async (req, reply) => {
    const { revision, question, reference, mode } = z
      .strictObject({
        revision: text,
        question: text,
        reference: text.optional(),
        mode: z.enum(['quick', 'replay']).optional(),
      })
      .parse(req.body);
    try {
      const output =
        mode === 'replay'
          ? await replayReading(
              req.params.id,
              revision,
              question,
              AbortSignal.timeout(180000),
            )
          : await previewReading(req.params.id, revision, question, reference);
      return (
        output ??
        reply.code(404).send({ error: '找不到选定的站点版本或参考文件' })
      );
    } catch {
      return reply
        .code(422)
        .send({ error: '试读没有完成，请检查模型和资料后重试。' });
    }
  });
  app.get('/provider-costs', costReport);
  const costPeriod = z.strictObject({
    days: z.coerce
      .number()
      .int()
      .refine((v) => [1, 7, 30, 90].includes(v))
      .default(30),
  });
  app.get('/provider-costs/estimate', async (req) =>
    estimatedCost(getDbPool(), costPeriod.parse(req.query).days),
  );
  app.get('/provider-costs/review', (req) =>
    costExceptions(costFilters.parse(req.query)),
  );
  app.post(
    '/provider-costs/evidence',
    async (req, reply) =>
      (await submitCostEvidence(req.body)) ??
      reply.code(409).send({
        error:
          '请检查凭证是否重复、调用版本和时间范围，或缩小到 5000 次以内后重新预览。',
      }),
  );
  app.post('/provider-costs/withdraw', async (req, reply) =>
    (await withdrawEvidence(req.body))
      ? { success: true }
      : reply.code(409).send({ error: '该凭证已撤销或不存在' }),
  );
  app.put<ById>('/provider-costs/:id', async (req, reply) => {
    const { input, output, revision } = z
      .strictObject({
        input: rate,
        output: rate,
        revision: version.or(z.literal(0)),
      })
      .parse(req.body);
    return (await setRate(req.params.id, input, output, revision))
      ? { success: true }
      : reply.code(409).send({ error: '模型配置已变化，请刷新后核对节点' });
  });
}

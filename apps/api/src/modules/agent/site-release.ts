import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import type {
  SitePlan,
  SiteReleaseList,
  SitePreview,
} from '@fateclaw/contracts/agent';
import { PI_THINKING_LEVELS } from '@fateclaw/contracts/agent';
import { transaction } from '#infrastructure/transaction';
import { captureCapabilities } from './capabilities.js';
import { preflightModels } from '#modules/system/model-preflight';
import { getDefaultMaxOutputTokens } from '#shared/output-token-policy';
import { resolveContextWindow } from '#shared/model-context-window';
import { liveReleaseKey } from './release-identity.js';

const label = z.string().trim().min(1).max(100);
const text = z.string().trim().min(1).max(4000);
const routeSchema = z.strictObject({
  id: z.string().min(1).max(256),
  revision: z.string().min(1).max(256),
  scope: z.string().max(350),
  priority: z.number().int().min(0).max(100),
  chart: z.string().max(64),
  aliases: z.array(z.string().min(2).max(48)).max(12),
  isDefault: z.boolean(),
});
export const releaseRequest = z
  .strictObject({
    label,
    profile: z.strictObject({
      identity: text,
      instructions: text,
      style: text,
      interpretation: text,
      tools: text,
    }),
    skills: z.array(routeSchema).max(1000),
    pool: z.strictObject({
      displayName: text,
      thinking: z.enum(PI_THINKING_LEVELS),
      primary: z.string().min(1),
      input: z.number().int().min(0),
      output: z.number().int().min(0),
      nodes: z
        .array(
          z.strictObject({
            id: z.string().min(1),
            weight: z.number().int().min(1).max(1000),
            enabled: z.boolean(),
            window: z.number().int().min(8192).max(2_000_000).nullable(),
          }),
        )
        .min(1)
        .max(20),
    }),
    confirm: z.string().length(64).optional(),
  })
  .strict();
const digest = (v: unknown) =>
  createHash('sha256')
    .update(
      JSON.stringify(v, (_, x) =>
        x && typeof x === 'object' && !Array.isArray(x)
          ? Object.fromEntries(
              Object.keys(x)
                .sort()
                .map((k) => [k, x[k]]),
            )
          : x,
      ),
    )
    .digest('hex');

async function current(db: PoolClient) {
  const caps = await captureCapabilities(db);
  const {
    rows: [pool],
  } = await db.query(
    `SELECT display_name AS "displayName",thinking_level AS thinking,primary_node_id AS primary,input_token_price_per_million_coins AS input,output_token_price_per_million_coins AS output,revision FROM official_model_pool_settings WHERE id='default'`,
  );
  const { rows: nodes } =
    await db.query(`SELECT n.model_config_id id,n.weight,n.revision,m.display_name,m.model_name,m.pi_api,m.base_url,m.enabled,m.extra_json,
 EXISTS(SELECT 1 FROM system_secrets s WHERE s.key=m.api_key_secret_key AND s.secret_value<>'') ready
 FROM official_model_pool_nodes n JOIN official_model_configs m ON m.id=n.model_config_id WHERE n.pool_id='default' ORDER BY n.model_config_id`);
  const { revision, ...profile } = caps.profile;
  return { caps, pool, nodes, profile, profileRevision: revision };
}
function livePlan(c: Awaited<ReturnType<typeof current>>): SitePlan {
  return {
    profile: c.profile,
    skills: c.caps.skills.map((s) => ({
      id: s.id,
      revision: s.revision,
      scope: s.scope,
      priority: s.priority,
      chart: s.chart ?? '',
      aliases: s.aliases ?? [],
      isDefault: !!s.isDefault,
    })),
    pool: {
      name: c.pool.displayName,
      thinking: c.pool.thinking,
      input: c.pool.input,
      output: c.pool.output,
      primary: c.pool.primary,
      nodes: c.nodes.map((n) => ({
        id: n.id,
        weight: n.weight,
        enabled: n.enabled,
        window: Number(n.extra_json?.context_window_tokens) || null,
      })),
    },
  };
}
function checkPlan(c: Awaited<ReturnType<typeof current>>, plan: any) {
  const known = new Set(c.caps.skills.map((s) => s.id));
  if (plan.skills.some((s: any) => !known.has(s.id)))
    throw Object.assign(new Error('技能不存在或尚未发布'), { statusCode: 409 });
  if (
    !plan.pool.nodes.some((n: any) => n.id === plan.pool.primary && n.enabled)
  )
    throw Object.assign(new Error('主节点必须启用'), { statusCode: 409 });
  const nodes = c.nodes.filter((n: any) =>
    plan.pool.nodes.some((x: any) => x.id === n.id && x.enabled),
  );
  if (!nodes.length || nodes.some((n) => !n.ready))
    throw Object.assign(new Error('模型节点缺少有效凭据'), { statusCode: 409 });
  return nodes;
}
export async function previewRelease(raw: unknown): Promise<SitePreview> {
  const input = releaseRequest.parse(raw);
  return transaction(async (db) => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const c = await current(db);
    checkPlan(c, input);
    const nodes = input.pool.nodes
      .filter((n) => n.enabled)
      .map(
        (n) =>
          ({
            name: n.id,
            protocol:
              c.nodes.find((x) => x.id === n.id)?.pi_api ??
              'openai-completions',
            window:
              n.window ??
              resolveContextWindow({
                model: c.nodes.find((x) => x.id === n.id)?.model_name ?? n.id,
              }),
            output: getDefaultMaxOutputTokens(n.id, n.window),
          }) as const,
      );
    const check = await preflightModels(nodes as any, c.caps);
    const version = digest([input.profile, input.skills, input.pool]);
    return {
      confirm: digest([version, c.pool.revision, c.profileRevision]),
      check,
      changes: ['人格', '技能路由', '模型池', '计量配置'],
      version,
    };
  });
}
export async function publishRelease(raw: unknown) {
  const input = releaseRequest.parse(raw);
  return transaction(async (db) => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const c0 = await current(db);
    const checkNodes = c0.nodes
      .filter((n) => input.pool.nodes.some((x) => x.id === n.id && x.enabled))
      .map((n) => ({
        name: n.id,
        protocol: n.pi_api,
        window: resolveContextWindow({
          model: n.model_name,
          configured: input.pool.nodes.find((x) => x.id === n.id)?.window,
        }),
        output: getDefaultMaxOutputTokens(
          n.model_name,
          n.extra_json?.context_window_tokens as number | null,
        ),
      }));
    const check = await preflightModels(checkNodes as any, c0.caps);
    const version = digest([input.profile, input.skills, input.pool]);
    const confirm = digest([version, c0.pool.revision, c0.profileRevision]);
    if (!input.confirm || input.confirm !== confirm)
      throw Object.assign(new Error('发布预览已失效，请重新预检'), {
        statusCode: 409,
      });
    if (!check.ok)
      throw Object.assign(new Error('存在未通过的模型场景'), {
        statusCode: 409,
      });
    const nextProfile = c0.profileRevision + 1;
    await db.query(
      'INSERT INTO agent_profiles(revision,profile) VALUES($1,$2)',
      [nextProfile, JSON.stringify(input.profile)],
    );
    await db.query(
      `UPDATE official_model_pool_settings
       SET display_name=$1,thinking_level=$2,input_token_price_per_million_coins=$3,
           output_token_price_per_million_coins=$4,primary_node_id=$5,
           revision=revision+1,updated_at=now() WHERE id='default'`,
      [
        input.pool.displayName,
        input.pool.thinking,
        input.pool.input,
        input.pool.output,
        input.pool.primary,
      ],
    );
    for (const node of input.pool.nodes) {
      await db.query(
        `UPDATE official_model_pool_nodes SET weight=$2 WHERE model_config_id=$1 AND pool_id='default'`,
        [node.id, node.weight],
      );
      await db.query(
        `UPDATE official_model_configs SET enabled=$2,updated_at=now() WHERE id=$1`,
        [node.id, node.enabled],
      );
    }
    for (const skill of input.skills)
      await db.query(
        `INSERT INTO skill_routing(skill_id,scope,priority,chart,aliases,is_default)
       VALUES($1,$2,$3,$4,$5,$6)
       ON CONFLICT(skill_id) DO UPDATE SET scope=EXCLUDED.scope,priority=EXCLUDED.priority,
         chart=EXCLUDED.chart,aliases=EXCLUDED.aliases,is_default=EXCLUDED.is_default,
         revision=skill_routing.revision+1`,
        [
          skill.id,
          skill.scope,
          skill.priority,
          skill.chart,
          skill.aliases,
          skill.isDefault,
        ],
      );
    const c = {
      ...c0,
      profileRevision: nextProfile,
      pool: { ...c0.pool, revision: c0.pool.revision + 1 },
    };
    const snapshot = {
      profile: input.profile,
      skills: input.skills,
      pool: input.pool,
      modelRevision: c.pool.revision,
    };
    const stateKey = liveReleaseKey(c.caps, c.pool.revision);
    const {
      rows: [row],
    } = await db.query(
      `INSERT INTO site_releases(label,profile_revision,model_revision,state_key,snapshot)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(state_key) DO UPDATE SET label=EXCLUDED.label RETURNING id`,
      [input.label, c.profileRevision, c.pool.revision, stateKey, snapshot],
    );
    return { id: row.id, version };
  });
}
export async function releaseOverview(): Promise<SiteReleaseList> {
  return transaction(async (db) => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const c = await current(db);
    const { rows: history } = await db.query(
      `SELECT id,label,created_at AS created,restored_from AS source,profile_revision AS profile,model_revision AS model,jsonb_array_length(snapshot->'skills')::int AS skill_count,(SELECT count(*)::int FROM agent_requests a WHERE a.decision->>'release'=s.id::text) turns FROM site_releases s ORDER BY created_at DESC LIMIT 50`,
    );
    return {
      version: digest([c.profileRevision, c.pool.revision, c.caps.skills]),
      profile: c.profileRevision,
      model: c.pool.revision,
      plan: livePlan(c),
      charts: c.caps.charts,
      skills: [],
      nodes: c.nodes.map((n) => ({
        id: n.id,
        name: n.display_name,
        model: n.model_name,
        ready: n.ready,
      })),
      history,
    };
  });
}

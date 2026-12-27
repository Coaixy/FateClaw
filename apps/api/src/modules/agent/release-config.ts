import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  PI_THINKING_LEVELS,
  CHART_TITLES,
  type SitePlan,
  type SiteReleaseList,
} from '@fateclaw/contracts/agent';
import { transaction } from '#infrastructure/transaction';
import {
  readModelConfig,
  defaultAuthMode,
  type PlatformModelNode,
} from '#infrastructure/repositories/config-repository';
import { readSkillMarkdownMetadata } from '@fateclaw/contracts/skills/content';
import { captureCapabilities, agentProfile } from './capabilities.js';
import { releaseKey, liveReleaseKey } from './release-identity.js';

const text = z.string().trim().min(1).max(4000);
const identifier = z.string().min(1).max(256);
const money = z.number().int().min(0).max(1000000);
const route = z.strictObject({
  id: identifier,
  revision: identifier,
  scope: z.string().trim().max(350),
  priority: z.number().int().min(0).max(100),
  chart: z.string().refine((c) => !c || Object.hasOwn(CHART_TITLES, c)),
  aliases: z.array(z.string().trim().min(2).max(48)).max(12),
  isDefault: z.boolean(),
});
const proposal = z.strictObject({
  profile: z.strictObject({
    identity: text,
    style: text,
    instructions: text,
    tools: text,
    interpretation: text,
  }),
  skills: z.array(route).max(1000),
  pool: z.strictObject({
    name: z.string().trim().min(1).max(120),
    thinking: z.enum(PI_THINKING_LEVELS),
    primary: identifier,
    input: money,
    output: money,
    nodes: z
      .array(
        z.strictObject({
          id: identifier,
          weight: z.number().int().min(1).max(1000),
          enabled: z.boolean(),
          window: z.number().int().min(8192).max(2_000_000).nullable(),
        }),
      )
      .min(1)
      .max(20),
  }),
});
export const request = z
  .strictObject({
    version: z.string().length(64),
    label: z.string().trim().min(1).max(100),
    plan: proposal.optional(),
    restore: z.uuid().optional(),
    confirm: z.string().length(64).optional(),
  })
  .refine((v) => !!v.restore !== !!v.plan);
export function conflict(message: string): never {
  throw Object.assign(new Error(message), { statusCode: 409 });
}
const binding = ({ model }: PlatformModelNode) =>
  releaseKey([
    model.pi_api,
    model.base_url,
    model.extra_json?.auth_mode ?? defaultAuthMode(model.pi_api),
  ]);
const snapshot = proposal.omit({ profile: true }).extend({
  pins: z.array(
    z.strictObject({
      id: identifier,
      name: z.string(),
      model: z.string(),
      binding: z.string().length(64),
    }),
  ),
  names: z.record(z.string(), z.string()),
  charts: z.array(z.string()),
});
type Snapshot = z.infer<typeof snapshot>;
type SkillOption = SiteReleaseList['skills'][number];

export async function live(db: PoolClient) {
  const caps = await captureCapabilities(db);
  const { nodes, pool } = await readModelConfig(db);
  const skills = (
    await db.query<SkillOption>(`SELECT s.id,s.skill_name name,s.current_revision_id draft,
  p.revision_id AS current,coalesce(c.revision,0) AS routing,left(coalesce(s.description,''),350) AS description
  FROM user_custom_skills s LEFT JOIN platform_skill_releases p ON p.skill_id=s.id
  LEFT JOIN skill_routing c ON c.skill_id=s.id
  WHERE s.user_id IS NULL AND s.deleted_at IS NULL AND s.install_status='installed'
  AND s.current_revision_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM platform_skill_trash t WHERE t.skill_id=s.id)
  ORDER BY s.dir_name,s.id`)
  ).rows;
  const { revision, ...profile } = caps.profile;
  const plan: SitePlan = {
    profile,
    skills: caps.skills.map((s) => ({
      id: s.id,
      revision: s.revision,
      scope: s.scope,
      priority: s.priority,
      chart: s.chart ?? '',
      aliases: s.aliases ?? [],
      isDefault: !!s.isDefault,
    })),
    pool: {
      name: pool.display_name,
      thinking: pool.thinking_level,
      input: pool.input_token_price_per_million_coins,
      output: pool.output_token_price_per_million_coins,
      primary:
        pool.primary_node_id ??
        nodes.find((n) => n.model.enabled)?.model.id ??
        '',
      nodes: nodes.map((n) => ({
        id: n.model.id,
        weight: n.weight,
        enabled: n.model.enabled,
        window: Number(n.model.extra_json?.context_window_tokens) || null,
      })),
    },
  };
  const key = liveReleaseKey(caps, pool.revision);
  const version = releaseKey([
    key,
    skills,
    plan,
    pool.enabled,
    nodes.map((n) => [
      n.revision,
      n.model.model_name,
      n.model.display_name,
      binding(n),
      n.hasSecret,
    ]),
  ]);
  return {
    key,
    version,
    plan,
    skills,
    nodes,
    caps,
    model: pool.revision,
    profile: revision,
    enabled: pool.enabled,
  };
}
export function releaseOverview(): Promise<SiteReleaseList> {
  return transaction(async (db) => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const current = await live(db);
    const history = await db.query(
      `SELECT s.id,s.label,s.created_at AS created,s.restored_from AS source,s.profile_revision AS profile,
   s.model_revision AS model,jsonb_array_length(s.snapshot->'skills') AS skill_count,
   (SELECT count(*)::int FROM agent_requests a WHERE a.engine='shared' AND a.decision ? 'release' AND a.decision->>'release'=s.id::text) turns,
   s.state_key=$1 AS active FROM site_releases s ORDER BY s.created_at DESC,s.id LIMIT 50`,
      [current.key],
    );
    return {
      version: current.version,
      profile: current.profile,
      model: current.model,
      plan: current.plan,
      current: history.rows.find((r) => r.active)?.id,
      history: history.rows.map(({ active: _active, ...item }) => item),
      charts: current.caps.charts,
      skills: current.skills,
      nodes: current.nodes.map((n) => ({
        id: n.model.id,
        name: n.model.display_name,
        model: n.model.model_name,
        ready: n.hasSecret,
      })),
    };
  });
}

type Current = Awaited<ReturnType<typeof live>>;
export type ReleaseInput = z.infer<typeof request>;
export async function resolvePlan(
  db: PoolClient,
  current: Current,
  input: ReleaseInput,
) {
  if (input.version !== current.version) conflict('版本已更新');
  if (input.plan) return { plan: input.plan };
  const {
    rows: [row],
  } = await db.query(
    `SELECT a.revision,a.profile,s.snapshot
    FROM site_releases s JOIN agent_profiles a ON s.profile_revision=a.revision WHERE s.id=$1`,
    [input.restore],
  );
  const result = snapshot.safeParse(row?.snapshot);
  if (!result.success) conflict('该版本不可回退');
  const stored = result.data;
  if (
    releaseKey([...stored.charts].sort()) !==
    releaseKey([...current.caps.charts].sort())
  )
    conflict('排盘目录已变更');
  const { revision: _revision, ...profile } = agentProfile(row);
  return {
    stored,
    plan: { profile, skills: stored.skills, pool: stored.pool },
  };
}

export function snapshotOf(current: Current): Snapshot {
  return {
    skills: current.plan.skills,
    pool: current.plan.pool,
    charts: current.caps.charts,
    pins: current.nodes.map((n) => ({
      id: n.model.id,
      name: n.model.display_name,
      model: n.model.model_name,
      binding: binding(n),
    })),
    names: Object.fromEntries(current.caps.skills.map((s) => [s.id, s.name])),
  };
}

export async function resolveSkills(
  db: PoolClient,
  current: Current,
  plan: SitePlan,
  stored?: Snapshot,
) {
  const defaults = new Set<string>(),
    selected = new Set<string>();
  const choices = new Map(
    current.skills.map((s, i) => [s.id, { ...s, order: i }]),
  );
  const previous = new Map(current.caps.skills.map((s) => [s.id, s]));
  const { rows } = await db.query<{
    id: string;
    revision: string;
    checksum: string;
    body: string;
  }>(
    `SELECT r.skill_id id,r.id revision,r.checksum,file->>'content' body
    FROM jsonb_to_recordset($1::jsonb) AS wanted(id text,revision text)
    JOIN skill_content_revisions r ON r.skill_id=wanted.id AND r.id=wanted.revision
    JOIN user_custom_skills s ON s.id=r.skill_id AND s.user_id IS NULL
    CROSS JOIN LATERAL jsonb_array_elements(r.files) file WHERE file->>'path'='SKILL.md'`,
    [JSON.stringify(plan.skills)],
  );
  const content = new Map(rows.map((r) => [r.id, r]));
  const entries = plan.skills
    .map((item) => {
      const found = choices.get(item.id),
        row = content.get(item.id);
      if (
        !found ||
        selected.has(item.id) ||
        (!stored &&
          item.revision !== found.current &&
          item.revision !== found.draft)
      )
        conflict('技能版本不可用');
      if (!row?.body?.trim() || row.revision !== item.revision)
        conflict('技能内容缺失');
      if (item.chart && !current.caps.charts.includes(item.chart))
        conflict('盘种未启用');
      if (item.isDefault) {
        if (!item.chart || defaults.has(item.chart)) conflict('默认解读冲突');
        defaults.add(item.chart);
      }
      selected.add(item.id);
      const prior = previous.get(item.id);
      const name = stored
        ? stored.names[item.id]
        : prior?.revision === item.revision
          ? prior.name
          : found.name;
      if (!name) conflict('技能名称缺失');
      const { description } = readSkillMarkdownMetadata(row.body, name);
      return {
        ...item,
        name,
        description,
        scope: item.scope || description.slice(0, 350),
        checksum: row.checksum,
        generation: prior?.generation ?? 'preview',
      };
    })
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        choices.get(a.id)!.order - choices.get(b.id)!.order,
    );
  if (new Set(entries.map((s) => s.name)).size !== entries.length)
    conflict('技能名称重复');
  return entries;
}

// The authoritative connection stays in the current pool. A historical pin
// can restore a model name but cannot restore an old credential or endpoint.
export function resolvePool(
  current: Current,
  plan: SitePlan,
  stored?: Snapshot,
) {
  const { pool } = plan,
    seen = new Set<string>();
  if (!pool.nodes.some((n) => n.enabled && n.id === pool.primary))
    conflict('主节点未启用');
  const nodes = pool.nodes.map((n) => {
    const original = current.nodes.find((row) => row.model.id === n.id);
    const old = stored?.pins.find((x) => x.id === n.id);
    if (
      !original ||
      seen.has(n.id) ||
      (stored && (!old || old.binding !== binding(original)))
    )
      conflict('节点绑定已变更');
    if (n.enabled && !original.hasSecret) conflict('节点凭据不可用');
    seen.add(n.id);
    return {
      id: n.id,
      displayName: old?.name ?? original.model.display_name,
      piApi: original.model.pi_api,
      baseUrl: original.model.base_url ?? null,
      modelName: old?.model ?? original.model.model_name,
      enabled: n.enabled,
      weight: n.weight,
      contextWindowTokens: n.window,
    };
  });
  for (const n of current.nodes)
    if (!seen.has(n.model.id)) {
      if (!stored) conflict('节点列表不完整');
      nodes.push({
        id: n.model.id,
        displayName: n.model.display_name,
        piApi: n.model.pi_api,
        baseUrl: n.model.base_url ?? null,
        modelName: n.model.model_name,
        enabled: false,
        weight: n.weight,
        contextWindowTokens:
          Number(n.model.extra_json?.context_window_tokens) || null,
      });
    }
  return nodes;
}

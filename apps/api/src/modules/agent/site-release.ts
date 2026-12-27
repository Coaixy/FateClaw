import type { PoolClient } from 'pg';
import type { SitePreview } from '@fateclaw/contracts/agent';
import { transaction } from '#infrastructure/transaction';
import { writeModelConfig } from '#infrastructure/repositories/config-repository';
import { withdrawRelease } from '#infrastructure/repositories/platform-skills-repository';
import { preflightModels } from '#modules/system/model-preflight';
import { releaseKey } from './release-identity.js';
import {
  live,
  request,
  resolvePlan,
  resolvePool,
  resolveSkills,
  snapshotOf,
  conflict,
  type ReleaseInput,
} from './release-config.js';
export { releaseOverview } from './release-config.js';

// The expensive sizing step uses a read-only snapshot. The short writer
// transaction below checks the same version again under the writer locks.
async function prepare(input: ReleaseInput) {
  const { plan, nodes, entries, current } = await transaction(async (db) => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const current = await live(db);
    const { plan, stored } = await resolvePlan(db, current, input);
    const nodes = resolvePool(current, plan, stored);
    const entries = await resolveSkills(db, current, plan, stored);
    return { plan, nodes, entries, current };
  });
  const check = await preflightModels(
    nodes.map((n) => ({
      id: n.id,
      display_name: n.displayName,
      pi_api: n.piApi,
      base_url: n.baseUrl,
      model_name: n.modelName,
      enabled: n.enabled,
      weight: n.weight,
      context_window_tokens: n.contextWindowTokens,
    })),
    {
      profile: { ...plan.profile, revision: current.profile + 1 },
      charts: current.caps.charts,
      skills: entries,
    },
  );
  const changes: string[] = [];
  if (releaseKey(plan.profile) !== releaseKey(current.plan.profile))
    changes.push('人格');
  if (releaseKey(plan.skills) !== releaseKey(current.plan.skills))
    changes.push('技能与路由');
  const { input: oldIn, output: oldOut, ...oldPool } = current.plan.pool;
  const { input: priceIn, output: priceOut, ...nextPool } = plan.pool;
  if (
    releaseKey(oldPool) !== releaseKey(nextPool) ||
    !current.enabled ||
    nodes.some(
      (n) =>
        current.nodes.find((x) => x.model.id === n.id)?.model.model_name !==
        n.modelName,
    )
  )
    changes.push('模型池');
  if (oldIn !== priceIn || oldOut !== priceOut) changes.push('计费');
  const confirm = releaseKey([
    input.version,
    input.label,
    input.restore,
    plan,
    check,
  ]);
  const target = {
    primary: nodes.find((n) => n.id === plan.pool.primary)!.displayName,
    nodes: nodes.filter((n) => n.enabled).length,
    input: plan.pool.input,
    output: plan.pool.output,
    skills: entries.map((s) => s.name),
  };
  return { preview: { confirm, check, changes, target }, nodes, plan, entries };
}

export async function previewRelease(raw: unknown): Promise<SitePreview> {
  return (await prepare(request.parse(raw))).preview;
}

type Current = Awaited<ReturnType<typeof live>>;
async function updateSkills(
  db: PoolClient,
  prior: Current,
  entries: Awaited<ReturnType<typeof resolveSkills>>,
) {
  const ids = new Set(entries.map((s) => s.id));
  for (const s of prior.caps.skills)
    if (!ids.has(s.id)) await withdrawRelease(db, s.id);
  // Clear displaced defaults before swapping them between two selected skills.
  await db.query(
    `UPDATE skill_routing SET is_default=false,revision=revision+1
   WHERE is_default AND (skill_id=ANY($1::text[]) OR chart=ANY($2::text[]))`,
    [
      prior.caps.skills.map((s) => s.id),
      entries.filter((s) => s.isDefault).map((s) => s.chart),
    ],
  );
  if (!entries.length) return;
  const rows = JSON.stringify(entries);
  await db.query(
    `WITH updated AS (
    INSERT INTO platform_skill_releases(skill_id,revision_id,dir_name,skill_name,description)
    SELECT s.id,x.revision,s.dir_name,x.name,x.description
    FROM jsonb_to_recordset($1::jsonb) x(id text,revision text,name text,description text)
    JOIN user_custom_skills s ON s.id=x.id
    ON CONFLICT(skill_id) DO UPDATE SET revision_id=EXCLUDED.revision_id,
     skill_name=EXCLUDED.skill_name,description=EXCLUDED.description,released_at=clock_timestamp()
    WHERE (platform_skill_releases.revision_id,platform_skill_releases.skill_name,platform_skill_releases.description)
       IS DISTINCT FROM (EXCLUDED.revision_id,EXCLUDED.skill_name,EXCLUDED.description)
    RETURNING revision_id)
    SELECT index_skill_revision(revision_id) FROM updated`,
    [rows],
  );
  await db.query(
    `INSERT INTO skill_routing(skill_id,scope,priority,chart,aliases,is_default)
    SELECT id,scope,priority,chart,aliases,"isDefault"
    FROM jsonb_to_recordset($1::jsonb) x(id text,scope text,priority int,chart text,aliases text[],"isDefault" boolean)
    ON CONFLICT(skill_id) DO UPDATE SET scope=EXCLUDED.scope,priority=EXCLUDED.priority,chart=EXCLUDED.chart,
      aliases=EXCLUDED.aliases,is_default=EXCLUDED.is_default,revision=skill_routing.revision+1`,
    [rows],
  );
}

async function record(
  db: PoolClient,
  state: Current,
  label: string,
  source?: string,
) {
  const {
    rows: [row],
  } = await db.query<{ id: string }>(
    `INSERT INTO site_releases
 (label,restored_from,profile_revision,model_revision,state_key,snapshot)
 VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(state_key) DO NOTHING RETURNING id`,
    [
      label,
      source ?? null,
      state.profile,
      state.model,
      state.key,
      snapshotOf(state),
    ],
  );
  return row?.id;
}

export async function publishRelease(raw: unknown): Promise<SitePreview> {
  const input = request.parse(raw);
  if (!input.confirm) conflict('缺少发布预检');
  const { preview, plan, nodes, entries } = await prepare(input);
  if (input.confirm !== preview.confirm) conflict('预检已失效');
  if (!preview.check.ok) conflict('预检未通过');
  return transaction(async (db) => {
    await db.query(
      "SELECT id FROM official_model_pool_settings WHERE id='default' FOR UPDATE",
    );
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtext('letfate:skill-routing'))",
    );
    await db.query(`LOCK TABLE agent_profiles,user_custom_skills,skill_routing,
    platform_skill_releases,platform_skill_trash,skill_global_config IN SHARE ROW EXCLUSIVE MODE`);
    const current = await live(db);
    if (current.version !== input.version) conflict('版本已更新');
    // Capture a restorable baseline even for the first joint publish or a
    // configuration that was previously edited by individual module.
    if (
      current.enabled &&
      current.plan.pool.nodes.some(
        (n) => n.enabled && n.id === current.plan.pool.primary,
      )
    )
      await record(db, current, '发布前版本');
    await db.query(
      'INSERT INTO agent_profiles(revision,profile) VALUES($1,$2)',
      [current.profile + 1, plan.profile],
    );
    await updateSkills(db, current, entries);
    await writeModelConfig(db, {
      revision: current.model,
      displayName: plan.pool.name,
      thinkingLevel: plan.pool.thinking,
      inputTokenPricePerMillionCoins: plan.pool.input,
      outputTokenPricePerMillionCoins: plan.pool.output,
      primaryNodeId: plan.pool.primary,
      nodes,
    });
    const final = await live(db);
    const released = await record(db, final, input.label, input.restore);
    if (!released) conflict('联合版本冲突');
    return { ...preview, released };
  });
}

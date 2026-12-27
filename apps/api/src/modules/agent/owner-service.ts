import {
  measureContext,
  contextBudget,
} from '@fateclaw/contracts/model-settings';
import {
  startBackgroundAttempt,
  endBackgroundAttempt,
} from '#modules/billing/model-attempts';
import { randomUUID } from 'node:crypto';
import type { AgentProfile } from '@fateclaw/contracts/agent';
import { getDbPool } from '#infrastructure/db-pool';
import { readProfile } from './capabilities.js';
import { resolveOfficialLlmRuntime } from '#modules/system/system-config';
import {
  defaultTextRunner,
  MemoryModelError,
} from '#modules/memory/model-client';

export async function previewReading(
  id: string,
  revision: string,
  question: string,
  reference?: string,
) {
  const db = getDbPool();
  const { rows } = await db.query(
    `SELECT s.skill_name, f->>'path' AS path, f->>'content' AS content
 FROM user_custom_skills s JOIN skill_content_revisions r ON r.skill_id=s.id
 CROSS JOIN LATERAL jsonb_array_elements(r.files) f
 WHERE s.id=$1 AND r.id=$2 AND s.deleted_at IS NULL AND s.user_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM platform_skill_trash WHERE skill_id=s.id)
 AND (f->>'path'='SKILL.md' OR f->>'path'=$3) ORDER BY (f->>'path'='SKILL.md') DESC`,
    [id, revision, reference ?? null],
  );
  if (
    !rows.length ||
    rows[0].path !== 'SKILL.md' ||
    (reference && !rows.some((x) => x.path === reference))
  )
    return null;
  const [profile, runtime] = await Promise.all([
    readProfile(),
    resolveOfficialLlmRuntime(),
  ]);
  const node = runtime?.poolNodes?.[0];
  if (!node || !runtime) throw new Error('未配置对话模型');
  const source = rows.map((x) => x.path + '\n' + x.content).join('\n');
  const limit = Math.min(
    40000,
    Math.max(1000, Math.floor(runtime.contextWindowTokens / 2) - 5000),
  );
  const maxOutputTokens = Math.min(runtime.maxOutputTokens, 2500);
  const idempotencyKey = 'preview:' + randomUUID();
  let usage,
    success = false;
  const systemPrompt = [
    profile.identity,
    profile.instructions,
    profile.style,
    profile.interpretation,
    profile.tools,
    '这是单项技能试读。依据下列资料和用户提供的事实回答，不调用外部工具，不虚构排盘。缺少资料时说明缺什么。',
    source.slice(0, limit),
  ].join('\n');
  await startBackgroundAttempt(
    idempotencyKey,
    node,
    'preview',
    idempotencyKey,
    contextBudget(
      measureContext({
        systemPrompt,
        messages: [{ role: 'user', content: question }],
      }),
      node.piApi,
    ).estimatedInput,
  );
  try {
    const result = await defaultTextRunner({
      signal: AbortSignal.timeout(75000),
      timeoutMs: 75000,
      purpose: 'agent.preview',
      connection: { ...node, contextWindowTokens: runtime.contextWindowTokens },
      maxOutputTokens,
      systemPrompt,
      input: question,
    });
    usage = result.usage;
    success = true;
    return {
      text: result.text,
      usage,
      truncated: source.length > limit,
      revision,
    };
  } catch (e) {
    if (e instanceof MemoryModelError) usage = e.usage;
    throw e;
  } finally {
    await endBackgroundAttempt(idempotencyKey, {
      input: usage?.inputTokens ?? 0,
      output: usage?.outputTokens ?? 0,
      cacheRead: usage?.cacheRead,
      estimatedOutput: usage?.estimatedOutput,
      known:
        !!usage &&
        !usage.estimated &&
        usage.inputTokens + usage.outputTokens > 0,
      outcome: success ? 'success' : 'failure',
    });
  }
}
export async function saveProfile({ revision, ...profile }: AgentProfile) {
  const { rowCount } = await getDbPool().query(
    `INSERT INTO agent_profiles(revision,profile)
 SELECT $1::int+1,$2::jsonb WHERE $1=(SELECT max(revision) FROM agent_profiles)
 ON CONFLICT DO NOTHING`,
    [revision, JSON.stringify(profile)],
  );
  return rowCount ? { ...profile, revision: revision + 1 } : null;
}
export async function skillActivity(id: string) {
  const db = getDbPool();
  const {
    rows: [config],
  } = await db.query(
    `SELECT coalesce(r.scope,'') scope, coalesce(r.priority,50) priority,coalesce(r.revision,0) revision,
       coalesce(r.chart,'') chart,coalesce(r.aliases,'{}') aliases,coalesce(r.is_default,false) AS "isDefault",
       (SELECT count(*)::int FROM skill_reference_index i JOIN platform_skill_releases p ON p.revision_id=i.revision_id WHERE p.skill_id=s.id) AS files,
       (SELECT count(*)::int FROM agent_skill_reads x WHERE x.skill_id=s.id AND x.read_at>now()-interval '30 days') AS "fileReads",
       (SELECT count(DISTINCT request_id)::int FROM agent_skill_reads x WHERE x.skill_id=s.id AND x.read_at>now()-interval '30 days') AS opened
 FROM user_custom_skills s LEFT JOIN skill_routing r ON r.skill_id=s.id WHERE s.id=$1 AND s.deleted_at IS NULL`,
    [id],
  );
  if (!config) return null;
  const { rows: reads } = await db.query(
    `SELECT request_id,revision_id,path,operation,read_at FROM agent_skill_reads WHERE skill_id=$1 ORDER BY read_at DESC LIMIT 25`,
    [id],
  );
  return { ...config, reads };
}

export async function configureSkill(
  id: string,
  scope: string,
  priority: number,
  revision: number,
  route?: { chart: string; aliases: string[]; isDefault: boolean },
) {
  const db = await getDbPool().connect();
  try {
    await db.query('BEGIN');
    await db.query(
      "SELECT pg_advisory_xact_lock(hashtext('letfate:skill-routing'))",
    );
    const {
      rows: [current],
    } = await db.query(
      `SELECT coalesce(c.revision,0) revision,c.chart,c.aliases,c.is_default
   FROM user_custom_skills s LEFT JOIN skill_routing c ON c.skill_id=s.id WHERE s.id=$1 AND s.deleted_at IS NULL
   AND NOT EXISTS (SELECT FROM platform_skill_trash t WHERE t.skill_id=s.id) FOR UPDATE OF s`,
      [id],
    );
    if (!current || current.revision !== revision) {
      await db.query('ROLLBACK');
      return;
    }
    const chart = route?.chart ?? current.chart ?? '';
    const aliases = route?.aliases ?? current.aliases ?? [];
    const preferred = route?.isDefault ?? current.is_default ?? false;
    if (preferred) {
      if (!chart) throw new Error('请选择默认解读的盘种');
      await db.query(
        `UPDATE skill_routing SET is_default=false,revision=revision+1
     WHERE skill_id<>$1 AND chart=$2 AND is_default`,
        [id, chart],
      );
    }
    const {
      rows: [result],
    } = await db.query(
      `INSERT INTO skill_routing(skill_id,scope,priority,chart,aliases,is_default)
    VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT(skill_id) DO UPDATE SET scope=$2,priority=$3,chart=$4,aliases=$5,is_default=$6,revision=skill_routing.revision+1
    RETURNING scope,priority,revision,chart,aliases,is_default AS "isDefault"`,
      [id, scope, priority, chart, aliases, preferred],
    );
    await db.query('COMMIT');
    return result;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}

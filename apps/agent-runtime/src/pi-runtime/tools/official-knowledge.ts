import { defineTool } from './define-tool.js';
import { type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { OfficialSkillRef } from '@fateclaw/contracts/agent';
import { getAgentDbPool } from '#agent/agent-db';
import {
  completePiToolExecution,
  type PiToolRuntimeOptions,
} from './tool-execution.js';

export type KnowledgeAccess = {
  requestId: string;
  executionId: string;
  accountId: string;
  skills: OfficialSkillRef[];
  opened?: Set<string>;
  readReference?: import('@fateclaw/contracts/agent').TurnHost['readReference'];
};
export async function lookupSkill(
  access: KnowledgeAccess,
  ref: OfficialSkillRef,
  path: string,
  term?: string,
) {
  if (access.readReference) return access.readReference(ref, path, term);
  // Switching revisions keeps generation. Withdraw + re-enable invalidates older grants.
  // Execute authorization, reading and audit in one statement. No local file paths.
  const { rows } = await getAgentDbPool().query<{ path: string; body: string }>(
    `
 WITH allowed AS (
 SELECT rev.files FROM agent_requests a
 JOIN platform_skill_releases p ON p.skill_id=$4 AND p.generation=$5::uuid
 JOIN user_custom_skills s ON s.id=p.skill_id AND s.deleted_at IS NULL AND s.install_status='installed'
 JOIN skill_content_revisions rev ON rev.skill_id=p.skill_id AND rev.id=$6 AND rev.checksum=$7
 WHERE a.request_id=$1 AND a.execution_id=$2 AND a.account_id=$3
 AND a.state='running' AND (a.engine='legacy' OR a.lease_until>clock_timestamp()) AND a.cancel_requested_at IS NULL AND a.deadline_at>clock_timestamp()
 AND a.input->'capabilities'->'skills' @> jsonb_build_array(jsonb_build_object('id',$4::text,'revision',$6::text,'generation',$5::uuid,'checksum',$7::text))
 AND NOT EXISTS(SELECT 1 FROM platform_skill_trash t WHERE t.skill_id=p.skill_id)
 ), hits AS (
 SELECT f->>'path' path, CASE WHEN $9::text IS NULL THEN f->>'content'
 ELSE substring(f->>'content' FROM greatest(1,strpos(lower(f->>'content'),lower($9))-65) FOR 240) END body
 FROM allowed CROSS JOIN LATERAL jsonb_array_elements(files) f
 WHERE lower(f->>'path') LIKE '%.md' AND (
 ($9::text IS NULL AND f->>'path'=$8) OR ($9::text IS NOT NULL AND strpos(lower(f->>'content'),lower($9))>0))
 ORDER BY 1 LIMIT 12
 ), seen AS (
 INSERT INTO agent_skill_reads(request_id,skill_id,revision_id,name,path,operation)
 SELECT $1,$4,$6,$10,path,CASE WHEN $9::text IS NULL THEN 'read' ELSE 'grep' END FROM hits ON CONFLICT DO NOTHING
 )
 SELECT path,body FROM hits`,
    [
      access.requestId,
      access.executionId,
      access.accountId,
      ref.id,
      ref.generation,
      ref.revision,
      ref.checksum,
      path,
      term ?? null,
      ref.name,
    ],
  );
  return rows;
}

export function officialKnowledgeTools(
  options: PiToolRuntimeOptions,
  access: KnowledgeAccess,
): ToolDefinition[] {
  const opened = access.opened ?? new Set<string>();
  const params = Type.Object({
    path: Type.String({
      description:
        '使用目录中的编号和文件路径，例如 K1/SKILL.md 或 K1/docs/基础.md。',
    }),
    query: Type.Optional(Type.String({ description: 'grep 搜索的原文关键词' })),
    offset: Type.Optional(
      Type.Integer({ minimum: 1, description: '起始字符位置，从 1 开始' }),
    ),
  });
  return (['read', 'grep'] as const).map((name) =>
    defineTool({
      name,
      label: name === 'read' ? '查阅解读资料' : '检索解读资料',
      description:
        name === 'read'
          ? '按文件读取官方解读资料。先读取对应 SKILL.md，再按需查阅文中引用的 Markdown。'
          : '在已读入口的指定技能中按关键词检索，path 使用对应的 K编号/SKILL.md。',
      parameters: params,
      async execute(toolCallId, args) {
        const startedAt = Date.now();
        const respond = (output: string, isError = false) =>
          completePiToolExecution({
            options,
            toolCallId,
            toolName: name,
            params: args,
            output,
            isError,
            startedAt,
            traceType: 'pi_skill_' + name + '_completed',
            details: { output, isError },
          });
        if (!access.skills.length)
          return respond(
            '当前没有已发布的解读资料。请直接回应用户，不要编造资料。',
          );
        const match = /^K([1-9]\d*)\/(.+\.md)$/i.exec(args.path.trim());
        const ref = match && access.skills[Number(match[1]) - 1];
        if (!match || !ref) return respond('请使用目录给出的完整路径。', true);
        const path = match[2];
        if (
          path.includes('\\') ||
          path.split('/').some((part) => !part || part === '.' || part === '..')
        )
          return respond('请使用目录给出的完整路径。', true);
        if ((name === 'grep' || path !== 'SKILL.md') && !opened.has(ref.id))
          return respond('请先读取 K' + match[1] + '/SKILL.md。', true);
        const term = name === 'grep' ? args.query?.trim() : undefined;
        if (name === 'grep' && (!term || term.length > 100))
          return respond('请给出 1 至 100 字的搜索词。', true);
        try {
          const rows = await lookupSkill(access, ref, path, term);
          if (!rows.length)
            return respond(
              term
                ? '未匹配到资料。'
                : '此文件不可用，请核对路径或使用其他已发布资料。',
              !term,
            );
          if (term)
            return respond(
              rows
                .map((x) => 'K' + match[1] + '/' + x.path + '\n' + x.body)
                .join('\n\n'),
            );
          const body = rows[0].body;
          if (!body?.trim()) return respond('资料为空。', true);
          const offset = Math.max(0, (args.offset ?? 1) - 1);
          if (offset >= body.length) return respond('超出正文范围。', true);
          if (path === 'SKILL.md') opened.add(ref.id);
          const end = offset + 16000;
          return respond(
            '《' +
              ref.name +
              '》  K' +
              match[1] +
              '/' +
              path +
              '\n' +
              body.slice(offset, end) +
              (end < body.length ? '\n继续读取 offset=' + String(end + 1) : ''),
          );
        } catch {
          return respond(
            '此份资料暂时无法读取，请根据其他可用资料作答。',
            true,
          );
        }
      },
    }),
  );
}

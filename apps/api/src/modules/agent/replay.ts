import { randomUUID } from 'node:crypto';
import {
  type RunSharedTurn,
  type TurnHost,
  type OfficialSkillRef,
} from '@fateclaw/contracts/agent';
import { getDbPool } from '#infrastructure/db-pool';
import {
  executeDirectPaipan,
  listDirectPaipanCatalog,
} from '#modules/chat/paipan-runtime';
import { DirectPaipanError } from '#modules/chat/paipan-errors';
import { fingerprint } from '#modules/chat/chart-receipt';
import { chartToolInput } from '#modules/chat/chart-input';
import { resolveOfficialLlmRuntime } from '#modules/system/system-config';
import { llmRuntimeToSnapshot } from '#runtime/ai-chat-admission';
import { captureCapabilities } from './capabilities.js';
import {
  startBackgroundAttempt,
  endBackgroundAttempt,
} from '#modules/billing/model-attempts';

export async function replayReading(
  id: string,
  revision: string,
  question: string,
  signal: AbortSignal,
) {
  const db = getDbPool();
  const [
    caps,
    runtime,
    {
      rows: [item],
    },
  ] = await Promise.all([
    captureCapabilities(db),
    resolveOfficialLlmRuntime(),
    db.query(
      `
    SELECT s.id,s.skill_name name,r.id revision,r.checksum,r.files,
      coalesce(nullif(c.scope,''),s.description,'') scope,coalesce(c.priority,50) priority,c.chart,c.aliases,c.is_default AS "isDefault"
    FROM user_custom_skills s JOIN skill_content_revisions r ON r.skill_id=s.id
     LEFT JOIN skill_routing c ON c.skill_id=s.id
    WHERE s.id=$1 AND r.id=$2 AND s.user_id IS NULL AND s.deleted_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM platform_skill_trash t WHERE t.skill_id=s.id)`,
      [id, revision],
    ),
  ]);
  if (!item) return null;
  if (!runtime?.poolNodes?.length) throw new Error('没有可用的对话节点');
  const { files, ...meta } = item as OfficialSkillRef & {
    files: Array<{ path: string; content: string }>;
  };
  const draft: OfficialSkillRef = { ...meta, generation: 'draft' };
  const catalogue = [draft, ...caps.skills.filter((s) => s.id !== id)].sort(
    (a, b) => b.priority - a.priority || a.name.localeCompare(b.name),
  );
  const skills = catalogue;
  const selected = new Set<string>();
  const requestId = 'preview:' + randomUUID(),
    sessionId = 'session-' + requestId,
    now = new Date();
  const opened = new Set<string>();
  let inputTokens = 0,
    outputTokens = 0,
    attempts = 0,
    truncated = false;
  const calls = new Map<string, string>();
  const boards = new Map<string, Awaited<ReturnType<TurnHost['paipan']>>>();
  const actions: string[] = [];
  const active = async (ref: OfficialSkillRef) => {
    const {
      rows: [found],
    } = await db.query(
      `SELECT 1 FROM user_custom_skills s JOIN skill_content_revisions r ON r.skill_id=s.id
    WHERE s.id=$1 AND s.deleted_at IS NULL AND r.id=$2 AND r.checksum=$3
      AND NOT EXISTS(SELECT FROM platform_skill_trash WHERE skill_id=s.id)
      AND (($4='draft' AND s.user_id IS NULL) OR EXISTS(SELECT 1 FROM platform_skill_releases p
       WHERE p.skill_id=s.id AND p.generation::text=$4))`,
      [ref.id, ref.revision, ref.checksum, ref.generation],
    );
    if (!found) throw new Error('试读资料已变更');
  };
  const host: TurnHost = {
    signal,
    publish() {},
    progress(e) {
      if (e.metadata?.tool_status === 'completed' && e.metadata.tool_name)
        actions.push(e.metadata.tool_name);
    },
    async beforeModel(data) {
      signal.throwIfAborted();
      for (const ref of skills.filter((x) => data.skillIds.includes(x.id)))
        await active(ref);
      await startBackgroundAttempt(
        data.attemptId,
        data.node,
        'preview',
        requestId,
        data.estimatedInput,
      );
      attempts++;
    },
    async afterModel(data) {
      inputTokens += data.input;
      outputTokens += data.output;
      await endBackgroundAttempt(data.attemptId, data);
    },
    async skillDocuments() {
      signal.throwIfAborted();
      for (const ref of skills) await active(ref);
      const { rows } = await db.query(
        'SELECT skill_id AS id, files FROM skill_content_revisions WHERE id=ANY($1::text[])',
        [skills.map((s) => s.revision)],
      );
      return rows;
    },
    async readReference(ref, path, term) {
      if (!skills.some((s) => s.id === ref.id && s.revision === ref.revision))
        return [];
      await active(ref);
      const list: typeof files =
        ref.id === id
          ? files
          : ((
              await db.query(
                'SELECT files FROM skill_content_revisions WHERE skill_id=$1 AND id=$2',
                [ref.id, ref.revision],
              )
            ).rows[0]?.files ?? []);
      return list
        .filter(
          (f) =>
            f.path.toLowerCase().endsWith('.md') &&
            (term
              ? f.content.toLowerCase().includes(term.toLowerCase())
              : f.path === path),
        )
        .slice(0, 12)
        .map((f) => {
          selected.add(ref.name);
          opened.add(ref.name + ' · ' + f.path);
          const start = term
            ? Math.max(
                0,
                f.content.toLowerCase().indexOf(term.toLowerCase()) - 65,
              )
            : 0;
          truncated ||=
            !term && f.content.length > (path === 'SKILL.md' ? 12000 : 3000);
          return {
            path: f.path,
            body: term ? f.content.slice(start, start + 240) : f.content,
          };
        });
    },
    async paipan(op) {
      if (op.mode === 'catalog')
        return {
          ok: true,
          mode: 'catalog',
          catalog: (await listDirectPaipanCatalog()).filter(
            (s) =>
              caps.charts.includes(s.skill) &&
              (!op.skill || op.skill === s.skill),
          ),
        };

      if (!caps.charts.includes(op.skill))
        return {
          ok: false,
          code: 'PAIPAN.SKILL_NOT_ENABLED',
          error: '盘种未启用',
        };
      try {
        const input = chartToolInput(op.skill, op.input, now);
        const hash = fingerprint(input);
        if (boards.has(op.skill))
          return calls.get(op.skill) === hash
            ? boards.get(op.skill)!
            : {
                ok: false,
                code: 'PAIPAN.CALL_CONFLICT',
                error: '同一轮的排盘输入发生变化。',
              };
        const { skillContextEntry: entry } = await executeDirectPaipan({
          skillDir: op.skill,
          input,
          accountId: requestId,
        });
        const saved = {
          ok: true as const,
          mode: 'create' as const,
          sessionId,
          board: {
            source: 'official_paipan' as const,
            sourceMessageId: requestId + '-' + op.skill,
            skill: op.skill,
            artifactData: entry.artifactData,
            artifactTitle: entry.artifactTitle,
            promptText: entry.output,
            createdAt: now.toISOString(),
            isCurrent: true,
          },
        };
        calls.set(op.skill, hash);
        boards.set(op.skill, saved);
        return saved;
      } catch (error) {
        if (error instanceof DirectPaipanError)
          return { ok: false, code: error.code, error: error.message };
        throw error;
      }
    },
    async visualization() {
      return {
        ok: false,
        code: 'VISUALIZATION.PREVIEW',
        error: '试读不保存图像，请用文字表达。',
      };
    },
    async memory() {
      return {
        ok: false,
        code: 'MEMORY.DISABLED',
        error: '试读不使用个人记忆。',
      };
    },
  };
  const path = import.meta.url.endsWith('.ts')
    ? 'src/shared-turn.ts'
    : 'dist/shared-turn.js';
  const { runSharedTurn } = (await import(
    new URL('../../../../agent-runtime/' + path, import.meta.url).href
  )) as { runSharedTurn: RunSharedTurn };
  const result = await runSharedTurn(
    {
      accountId: 'web:preview',
      ownerUserId: 'preview',
      sessionId,
      userMessageId: randomUUID(),
      requestId,
      executionId: randomUUID(),
      acceptedAtMs: now.getTime(),
      inputKind: 'normal',
      userMessage: question,
      history: [],
      capabilities: { ...caps, skills, suggestedSkillIds: [draft.id] },
      llmRuntime: llmRuntimeToSnapshot(runtime),
      memoryScope: {
        scopeId: requestId,
        ownerUserId: 'preview',
        actorKey: 'preview',
        audienceKey: 'preview',
        subjectId: 'preview',
        epoch: 0,
        contextGeneration: 0,
        learningEnabled: false,
        recallEnabled: false,
        chatEditingEnabled: false,
        ownerAudience: false,
      },
    },
    host,
  );
  return {
    revision,
    text: result.text,
    truncated,
    usage: { inputTokens, outputTokens },
    replay: {
      route: selected.size ? 'agent' : 'none',
      chart: boards.keys().next().value,
      matched: [...selected],
      files: [...opened],
      attempts,
      boards: boards.size,
      actions,
      estimatedCoins:
        Math.round(
          (inputTokens * runtime.inputTokenPricePerMillionCoins +
            outputTokens * runtime.outputTokenPricePerMillionCoins) /
            10000,
        ) / 100,
    },
  };
}

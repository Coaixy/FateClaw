import { it, expect } from 'vitest';
import { isolatedDatabase } from '../../isolated-db.js';
import {
  releaseOverview,
  previewRelease,
  publishRelease,
} from '#modules/agent/site-release';
import { savePlatformModelConfig } from '#infrastructure/repositories/config-repository';
import {
  saveSiteSkillDraft,
  trashPlatformSkill,
  restorePlatformSkill,
} from '#infrastructure/repositories/platform-skills-repository';
import { admitAgentRequest } from '#infrastructure/repositories/agent-requests-repository';
import { resolveOfficialLlmRuntime } from '#modules/system/system-config';
import { llmRuntimeToSnapshot } from '#runtime/ai-chat-admission';
import { listPaipanRegistry } from '#modules/chat/paipan-registry';
import { saveProfile } from '#modules/agent/owner-service';

const node = (name: string) => ({
  displayName: name,
  piApi: 'openai-completions' as const,
  baseUrl: 'https://local-test.invalid/v1',
  modelName: 'offline',
  enabled: true,
  contextWindowTokens: 128000,
  secretValue: 'only-test-credential',
  weight: 1,
});
const config = {
  displayName: '隔离服务',
  thinkingLevel: 'off' as const,
  inputTokenPricePerMillionCoins: 10,
  outputTokenPricePerMillionCoins: 20,
  nodes: [node('甲'), node('乙')],
};
const files = (content: string) => [
  { path: 'SKILL.md', content: '---\ndescription: 卦象\n---\n' + content },
];
const publish = async (input: object) => {
  const preview = await previewRelease(input);
  expect(preview.check.ok).toBe(true);
  return publishRelease({ ...input, confirm: preview.confirm });
};

isolatedDatabase('joint releases with real dispatch preflight', (db) => {
  const init = async () => {
    await savePlatformModelConfig(config);
    await db().query(
      `INSERT INTO skill_global_config(skill_name,globally_enabled)
   SELECT unnest($1::text[]),true ON CONFLICT(skill_name) DO UPDATE SET globally_enabled=true`,
      [listPaipanRegistry().map((s) => s.name)],
    );
    await saveSiteSkillDraft({ name: '初版', files: files('第一份技能') });
    return releaseOverview();
  };
  it('publishes the proposed capabilities and prices, freezes live requests, restores historical revisions and preserves drafts', async () => {
    const before = await init();
    const {
      plan,
      version,
      skills: [draft],
    } = before;
    const firstPlan = structuredClone(plan);
    firstPlan.profile.style = '只显示结论';
    firstPlan.pool.primary = plan.pool.nodes[1].id;
    firstPlan.pool.input = 42;
    firstPlan.pool.nodes[0].enabled = false;
    firstPlan.pool.nodes[1].window = 65536;
    firstPlan.pool.nodes[1].weight = 7;
    firstPlan.skills = [
      {
        id: draft.id,
        revision: draft.draft,
        scope: '第一版',
        chart: 'iching-paipan',
        priority: 88,
        aliases: ['初版六爻'],
        isDefault: true,
      },
    ];
    const first = { plan: firstPlan, version, label: '初次发布' };
    const preview = await previewRelease(first);
    expect(preview.check.profile).toBe(before.profile + 1);
    expect(preview.check.checks.map((c) => c.label)).toEqual([
      '日常问候',
      '带盘解读',
      '结构化补问',
      '长对话',
    ]);
    for (const scenario of preview.check.checks) {
      expect(scenario.ok).toBe(true);
      expect(scenario.nodes).toHaveLength(1);
      expect(scenario.nodes[0]).toMatchObject({
        window: 65536,
        name: '乙',
        fits: true,
      });
      expect(scenario.nodes[0].estimated).toBeGreaterThan(0);
    }
    expect(preview.changes).toEqual(['人格', '技能与路由', '模型池', '计费']);
    expect((await releaseOverview()).history).toHaveLength(0);
    await expect(
      publishRelease({ ...first, label: '换名', confirm: preview.confirm }),
    ).rejects.toMatchObject({ statusCode: 409 });
    const concurrent = await Promise.allSettled(
      [1, 2].map(() => publishRelease({ ...first, confirm: preview.confirm })),
    );
    expect(concurrent.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(concurrent.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { statusCode: 409 },
    });
    const active = await releaseOverview();
    expect(active.history).toHaveLength(2);
    expect(active.current).toBe(active.history[0].id);
    expect(active.plan.pool).toMatchObject({
      input: 42,
      primary: firstPlan.pool.primary,
    });
    expect(active.plan.pool.nodes).toEqual([...firstPlan.pool.nodes].reverse());
    expect(active.plan.skills).toEqual(firstPlan.skills);
    expect(active.plan.profile).toEqual(firstPlan.profile);
    expect(
      (
        await db().query(
          'SELECT revision_id FROM skill_reference_index WHERE revision_id=$1',
          [draft.draft],
        )
      ).rowCount,
    ).toBe(1);
    const runtime = llmRuntimeToSnapshot((await resolveOfficialLlmRuntime())!);
    expect(runtime.poolNodes).toHaveLength(1);
    expect(runtime.inputTokenPricePerMillionCoins).toBe(42);
    await db()
      .query(`INSERT INTO users(id,created_at,purchased_coins) VALUES('u',now(),500);
   INSERT INTO chat_sessions(id,user_id,account_id) VALUES('r','u','web:u'),('s','u','web:u')`);
    const submit = (id: string) =>
      admitAgentRequest({
        requestId: id,
        ownerUserId: 'u',
        runtime,
        shared: true,
        deadlineAt: Date.now() + 60_000,
        input: {
          requestId: id,
          sessionId: id,
          accountId: 'web:u',
          userMessage: '测试',
          userMessageId: 'q' + id,
          inputKind: 'normal',
          history: [],
          messageToPersist: {
            id: 'q' + id,
            user_id: 'u',
            account_id: 'web:u',
            session_id: id,
            sender: 'u',
            sender_name: '测试',
            content: '测试',
            timestamp: new Date().toISOString(),
          },
        },
      });
    await submit('r');
    expect(
      (
        await db()
          .query(`SELECT a.decision->>'release' id,p.manifest->>'release' AS frozen
    FROM agent_requests a JOIN agent_publications p ON p.id=a.decision->>'publication' WHERE a.request_id='r'`)
      ).rows[0],
    ).toEqual({ id: active.current, frozen: active.current });
    expect((await releaseOverview()).history[0].turns).toBe(1);
    const queued = {
      version: active.version,
      plan: active.plan,
      label: '旧预览',
    };
    const stale = await previewRelease(queued);
    await saveSiteSkillDraft({
      name: '第二版',
      existing: { id: draft.id, baseRevision: draft.draft },
      files: files('改版'),
    });
    await expect(
      publishRelease({ ...queued, confirm: stale.confirm }),
    ).rejects.toMatchObject({ statusCode: 409 });
    const updated = await releaseOverview();
    expect(updated.current).toBe(active.current);
    const amended = structuredClone(updated.plan);
    amended.skills[0] = {
      ...amended.skills[0],
      revision: updated.skills[0].draft,
      priority: 40,
      isDefault: false,
    };
    amended.pool.output = 123;
    amended.profile.identity = '第二版本';
    amended.pool.nodes[1].enabled = true;
    amended.pool.primary = amended.pool.nodes[1].id;
    await publish({
      version: updated.version,
      label: '第二次发布',
      plan: amended,
    });
    await expect(submit('s')).rejects.toThrow('版本已更新');
    const second = await releaseOverview();
    expect(second.current).not.toBe(active.current);
    expect(second.plan.skills[0].revision).toBe(updated.skills[0].draft);
    const result = await publish({
      restore: active.current,
      label: '恢复第一版',
      version: second.version,
    });
    const restored = await releaseOverview();
    expect(restored.current).toBe(result.released);
    expect(restored.history[0].source).toBe(active.current);
    expect(restored.plan).toEqual(active.plan);
    expect(restored.skills[0].draft).toBe(updated.skills[0].draft);
    expect(restored.skills[0].current).toBe(draft.draft);
    expect(
      JSON.stringify([
        restored,
        (await db().query('SELECT * FROM site_releases')).rows,
        preview,
      ]),
    ).not.toMatch(/local-test.invalid|only-test-credential|api_key/);
    expect(
      (await db().query('SELECT skill_name FROM platform_skill_releases'))
        .rows[0].skill_name,
    ).toBe('初版');
    const baseline = active.history[1].id;
    await publish({
      restore: baseline,
      label: '恢复基线',
      version: restored.version,
    });
    const reset = await releaseOverview();
    expect(reset.plan).toEqual(plan);
    expect(reset.skills[0].draft).toBe(updated.skills[0].draft);
    expect((await db().query('SELECT * FROM provider_usage')).rowCount).toBe(0);
    expect(
      (await db().query('SELECT * FROM wallet_transactions')).rowCount,
    ).toBe(0);
  }, 20000);
});
isolatedDatabase('release guards', (db) => {
  it('blocks missing skill bindings, credentials, deleted revisions and stale solo changes', async () => {
    await savePlatformModelConfig(config);
    await saveSiteSkillDraft({ name: '独立技能', files: files('初稿') });
    const seed = await releaseOverview();
    const source = seed.skills[0];
    seed.plan.skills = [
      {
        id: source.id,
        revision: source.draft,
        priority: 50,
        aliases: [],
        isDefault: false,
        scope: '初稿',
        chart: '',
      },
    ];
    await publish({
      label: '初次发布',
      plan: seed.plan,
      version: seed.version,
    });
    const current = await releaseOverview();
    const first = current.history[0];
    const restore = async () =>
      previewRelease({
        version: (await releaseOverview()).version,
        label: '回退',
        restore: first.id,
      });
    const [skill] = current.skills;
    const change = {
      label: '新版本',
      version: current.version,
      plan: current.plan,
    };
    const preview = await previewRelease(change);
    await saveProfile({
      ...current.plan.profile,
      revision: current.profile,
      identity: '另一位管理员',
    });
    await expect(
      publishRelease({ ...change, confirm: preview.confirm }),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect((await releaseOverview()).current).toBeUndefined();
    await trashPlatformSkill(skill.id, skill.draft);
    await expect(restore()).rejects.toThrow('技能版本不可用');
    await restorePlatformSkill(skill.id);
    expect((await restore()).check.ok).toBe(true);
    await db().query(
      `UPDATE official_model_configs SET base_url='https://replacement.invalid' WHERE id=$1`,
      [current.nodes[0].id],
    );
    await expect(restore()).rejects.toThrow('节点绑定');
    const updated = await releaseOverview();
    const invalid = structuredClone(updated.plan);
    invalid.pool.nodes.push(invalid.pool.nodes[0]);
    await expect(
      previewRelease({
        version: updated.version,
        plan: invalid,
        label: '重复',
      }),
    ).rejects.toThrow('节点绑定');
    await db().query(
      'DELETE FROM system_secrets WHERE key=(SELECT api_key_secret_key FROM official_model_configs WHERE id=$1)',
      [updated.plan.pool.primary],
    );
    await expect(
      previewRelease({
        version: (await releaseOverview()).version,
        plan: updated.plan,
        label: '缺凭据',
      }),
    ).rejects.toThrow('凭据');
  });
});
isolatedDatabase('joint preflight checks only the pending plan', (db) => {
  it('blocks an oversized pending prompt, without writing any draft, price or revision', async () => {
    await savePlatformModelConfig(config);
    const before = await releaseOverview();
    const invalid = structuredClone(before.plan);
    for (const k of Object.keys(invalid.profile) as Array<
      keyof typeof invalid.profile
    >)
      invalid.profile[k] = '测'.repeat(3900);
    invalid.pool.nodes.forEach((n) => {
      n.window = 8192;
    });
    const input = { version: before.version, plan: invalid, label: '预检阻塞' };
    const preview = await previewRelease(input);
    expect(preview.check.ok).toBe(false);
    expect(preview.check.checks.some((c) => !c.ok)).toBe(true);
    await expect(
      publishRelease({ ...input, confirm: preview.confirm }),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect((await releaseOverview()).version).toBe(before.version);
    expect((await db().query('SELECT id FROM site_releases')).rowCount).toBe(0);
  });
});

isolatedDatabase('failed release transaction', (db) => {
  it('rolls back the entire revision when even the last write fails', async () => {
    await savePlatformModelConfig(config);
    await saveSiteSkillDraft({ name: '待发布', files: files('草稿') });
    const initial = await releaseOverview();
    const plan = structuredClone(initial.plan);
    plan.profile.style = '不可生效';
    plan.pool.output = 321;
    plan.skills = [
      {
        id: initial.skills[0].id,
        revision: initial.skills[0].draft,
        priority: 1,
        scope: '',
        chart: '',
        aliases: [],
        isDefault: false,
      },
    ];
    await db().query(
      `ALTER TABLE site_releases ADD CONSTRAINT test_failure CHECK (label<>'冲突版本')`,
    );
    await expect(
      publish({ version: initial.version, plan, label: '冲突版本' }),
    ).rejects.toMatchObject({ code: '23514' });
    expect(await releaseOverview()).toEqual(initial);
    expect(
      (await db().query('SELECT * FROM platform_skill_releases')).rowCount,
    ).toBe(0);
    expect(
      (await db().query('SELECT * FROM skill_reference_index')).rowCount,
    ).toBe(0);
  });
});

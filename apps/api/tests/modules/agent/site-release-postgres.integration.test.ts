import { it, expect, vi } from 'vitest';
vi.mock('#modules/system/model-preflight', () => ({
  preflightModels: vi.fn(async () => ({ ok: true, profile: 1, checks: [] })),
}));
import { isolatedDatabase } from '../../isolated-db.js';
import {
  releaseOverview,
  previewRelease,
  publishRelease,
} from '#modules/agent/site-release';

isolatedDatabase('joint agent release identity', (db) => {
  it('previews four contexts, excludes credentials and records an immutable release', async () => {
    await db()
      .query(`INSERT INTO official_model_configs(id,model_key,pi_api,display_name,model_name,enabled,api_key_secret_key,extra_json)
    VALUES('release-node','release-node','openai-completions','Release node','offline',true,'release-secret','{"context_window_tokens":128000}');
    INSERT INTO official_model_pool_nodes(model_config_id,weight,pool_id) VALUES('release-node',1,'default');
    INSERT INTO system_secrets(key,secret_value) VALUES('release-secret','private-provider-key')`);
    const before = await releaseOverview();
    const input = {
      label: '隔离联合版本',
      profile: before.plan.profile,
      skills: [],
      pool: {
        displayName: '隔离服务',
        thinking: before.plan.pool.thinking,
        primary: 'release-node',
        input: before.plan.pool.input,
        output: before.plan.pool.output,
        nodes: [
          { id: 'release-node', weight: 1, enabled: true, window: 128000 },
        ],
      },
    };
    const preview = await previewRelease(input);
    console.log(JSON.stringify(preview.check));
    expect(preview.check.ok).toBe(true);
    const published = await publishRelease({
      ...input,
      confirm: preview.confirm,
    });
    expect(published.id).toBeTruthy();
    const after = await releaseOverview();
    expect(after.history[0].id).toBe(published.id);
    expect(JSON.stringify(after)).not.toContain('private-provider-key');
    await expect(
      publishRelease({ ...input, confirm: '0'.repeat(64) }),
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(
      (await db().query('SELECT count(*)::int AS n FROM site_releases')).rows[0]
        .n,
    ).toBe(1);
  });
});

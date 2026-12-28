import { beforeEach, expect, it } from 'vitest';
import type { RuntimeModelPoolNode } from '@fateclaw/contracts/model-settings';

import { databaseModelPoolHealth } from '#runtime/turns/model-health';
import { routingFactor } from '../../agent-runtime/src/model-pool-health.js';
import {
  getPlatformModelSettings,
  getPlatformModelRuntimeSettings,
  savePlatformModelConfig,
} from '#infrastructure/repositories/config-repository';
import { isolatedDatabase } from './isolated-db.js';
const node: RuntimeModelPoolNode = {
  modelConfigId: 'node-a',
  revision: 1,
  weight: 1,
  piApi: 'openai-completions',
  model: 'synthetic-model',
  providerKey: 'existing-alias',
  authMode: 'openai_api_key',
  apiKey: 'synthetic-value-a',
};
const inputNode = {
  id: node.modelConfigId,
  displayName: 'Provider A',
  piApi: 'openai-completions' as const,
  modelName: node.model,
  baseUrl: null,
  contextWindowTokens: null,
  enabled: true,
  weight: 1,
};
const input = {
  enabled: true,
  revision: 1,
  displayName: 'Pool',
  thinkingLevel: 'medium' as const,
  inputTokenPricePerMillionCoins: 2,
  outputTokenPricePerMillionCoins: 8,
  nodes: [inputNode],
};

isolatedDatabase('model pool PostgreSQL integration', (pool) => {
  beforeEach(async () => {
    await pool()
      .query(`UPDATE model_service SET primary_node_id=NULL,revision=1;
     DELETE FROM model_nodes;
     INSERT INTO model_nodes(id,model_key,pi_api,auth_mode,display_name,model_name)
      VALUES('node-a','existing-alias','openai-completions','openai_api_key','Provider A','synthetic-model');
     INSERT INTO model_credentials(model_id,secret_value) VALUES('node-a','synthetic-value-a');
     UPDATE model_service SET primary_node_id='node-a' WHERE id='default'`);
  });
  it('ignores stale, background, caller, and other revision observations', async () => {
    await pool().query(`INSERT INTO model_calls
      (id,model_id,model_revision,purpose,input_tokens,output_tokens,usage_known,attempt_status,failure_code,first_content_ms,created_at)
      SELECT 'schedule-'||i,'node-a',CASE WHEN i=6 THEN 2 ELSE 1 END,
         CASE WHEN i=5 THEN 'memory' ELSE 'chat' END,0,0,false,
         CASE WHEN i=1 THEN 'success' WHEN i=2 THEN 'dispatching' ELSE 'failure' END,
         CASE WHEN i=4 THEN 'context' WHEN i>=3 THEN 'rate_limit' END,2300,
         CASE WHEN i=7 THEN now()-interval '1 hour' ELSE now() END FROM generate_series(1,7) i`);
    const sample = (await databaseModelPoolHealth.recent!([node])).get(
      node.modelConfigId,
    );
    expect(sample).toMatchObject({
      samples: 2,
      failures: 1,
      throttled: 1,
      pending: 1,
      firstMs: 2300,
    });
    expect(routingFactor(sample)).toBeLessThan(0.5);
    expect(
      (await databaseModelPoolHealth.recent!([{ ...node, revision: 2 }])).size,
    ).toBe(0);
  });

  it('retains the primary through child edits and deletion, including reordered submissions and direct deletion attempts', async () => {
    await savePlatformModelConfig({
      ...input,
      nodes: [
        inputNode,
        {
          ...inputNode,
          id: undefined,
          displayName: 'Child',
          modelName: 'child-model',
          secretValue: 'synthetic-child-key',
        },
      ],
    });
    const childId = (await getPlatformModelSettings()).nodes.find(
      (entry) => entry.model.id !== node.modelConfigId,
    )!.model.id;
    await savePlatformModelConfig({
      ...input,
      revision: 2,
      nodes: [
        { ...inputNode, id: childId, displayName: 'Edited child', weight: 3 },
        inputNode,
      ],
    });
    expect((await getPlatformModelSettings()).pool.primary_node_id).toBe(
      node.modelConfigId,
    );
    await expect(
      savePlatformModelConfig({
        ...input,
        revision: 3,
        nodes: [{ ...inputNode, id: childId }],
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      pool().query('DELETE FROM model_nodes WHERE id=$1', [node.modelConfigId]),
    ).rejects.toMatchObject({ code: expect.stringMatching(/^(23001|23503)$/) });
    await savePlatformModelConfig({ ...input, revision: 3 });
    const remaining = await getPlatformModelSettings();
    expect(remaining.nodes.map((entry) => entry.model.id)).toEqual([
      node.modelConfigId,
    ]);
    expect(remaining.pool.primary_node_id).toBe(node.modelConfigId);
    expect(
      (await pool().query('SELECT model_id FROM model_credentials')).rows,
    ).toEqual([{ model_id: node.modelConfigId }]);
  });

  it('establishes the first saved node as primary on an unconfigured installation', async () => {
    await pool().query('UPDATE model_service SET primary_node_id=NULL');
    await pool().query('DELETE FROM model_nodes');
    const saved = await savePlatformModelConfig({
      ...input,
      nodes: [
        {
          ...inputNode,
          id: undefined,
          displayName: 'New primary',
          secretValue: 'synthetic-initial-key',
        },
      ],
    });
    expect(saved.pool.primary_node_id).toBe(saved.nodes[0].model.id);
  });

  it('persists mixed-model nodes and keeps metadata reads free of credential values', async () => {
    await savePlatformModelConfig({
      ...input,
      nodes: [
        inputNode,
        {
          ...inputNode,
          id: undefined,
          displayName: 'Provider B',
          piApi: 'anthropic-messages',
          modelName: 'synthetic-other-model',
          secretValue: 'synthetic-value-b',
          weight: 3,
        },
      ],
    });
    const metadata = await getPlatformModelSettings();
    expect(metadata.nodes).toHaveLength(2);
    expect(JSON.stringify(metadata)).not.toContain('synthetic-value-');
    expect(
      (await getPlatformModelRuntimeSettings()).nodes
        .map((entry) => entry.secretValue)
        .sort(),
    ).toEqual(['synthetic-value-a', 'synthetic-value-b']);
  });

  it('serializes concurrent configuration writers without mixing node weights and common prices', async () => {
    const writes = await Promise.allSettled(
      [1, 2].map((value) =>
        savePlatformModelConfig({
          ...input,
          displayName: `Writer ${value}`,
          inputTokenPricePerMillionCoins: value,
          nodes: [{ ...inputNode, weight: value }],
        }),
      ),
    );
    expect(writes.filter((w) => w.status === 'fulfilled')).toHaveLength(1);
    expect(
      writes.find((w) => w.status === 'rejected')?.reason.message,
    ).toContain('配置已更新');
    const saved = await getPlatformModelSettings();
    const value = Number(saved.pool.display_name.slice(-1));
    expect(saved.pool.input_token_price_per_million_coins).toBe(value);
    expect(saved.nodes[0].weight).toBe(value);
  });

  it('shares cooldowns, allows exactly one recovery probe, and ignores stale results after recovery', async () => {
    const first = await databaseModelPoolHealth.claim(node, 'first');
    const late = await databaseModelPoolHealth.claim(node, 'late');
    expect(first).not.toBeNull();
    await databaseModelPoolHealth.finish(node, first!, 'failure');
    expect(await databaseModelPoolHealth.claim(node, 'cooling')).toBeNull();
    await pool().query(
      "UPDATE model_nodes SET cooldown_until=now()-interval '1 second'",
    );
    const probes = await Promise.all(
      ['probe-a', 'probe-b'].map((token) =>
        databaseModelPoolHealth.claim(node, token),
      ),
    );
    expect(probes.filter(Boolean)).toHaveLength(1);
    await databaseModelPoolHealth.finish(
      node,
      probes.find(Boolean)!,
      'success',
    );
    await databaseModelPoolHealth.finish(node, late!, 'failure');
    const current = await pool().query(
      'SELECT failure_count,health_generation,cooldown_until FROM model_nodes',
    );
    expect(current.rows[0]).toMatchObject({
      failure_count: 0,
      health_generation: 2,
      cooldown_until: null,
    });
  });

  it('backs off failed probes and releases cancelled probes for another bounded attempt', async () => {
    const first = await databaseModelPoolHealth.claim(node, 'first');
    await databaseModelPoolHealth.finish(node, first!, 'failure');
    await pool().query(
      "UPDATE model_nodes SET cooldown_until=now()-interval '1 second'",
    );
    const cancelled = await databaseModelPoolHealth.claim(node, 'cancelled');
    await databaseModelPoolHealth.finish(node, cancelled!, 'release');
    const next = await databaseModelPoolHealth.claim(node, 'next');
    expect(next).not.toBeNull();
    await databaseModelPoolHealth.finish(node, next!, 'failure');
    const result = await pool().query(
      'SELECT failure_count,EXTRACT(EPOCH FROM cooldown_until-now()) AS seconds FROM model_nodes',
    );
    expect(result.rows[0].failure_count).toBe(2);
    expect(Number(result.rows[0].seconds)).toBeGreaterThan(59);
    expect(Number(result.rows[0].seconds)).toBeLessThanOrEqual(60);
  });

  it('rejects an old request revision and ignores its health report after a configuration change', async () => {
    const old = await databaseModelPoolHealth.claim(node, 'old');
    await savePlatformModelConfig({
      ...input,
      nodes: [{ ...inputNode, secretValue: 'synthetic-rotated-value' }],
    });
    expect(await databaseModelPoolHealth.claim(node, 'old-again')).toBeNull();
    await databaseModelPoolHealth.finish(node, old!, 'failure');
    const updated = await getPlatformModelSettings();
    expect(updated.nodes[0]).toMatchObject({
      revision: 2,
      failureCount: 0,
      cooldownUntil: null,
    });
  });
});

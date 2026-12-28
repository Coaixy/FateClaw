import { it, expect } from 'vitest';
import { isolatedDatabase } from '../../isolated-db.js';
import { preflightModels } from '#modules/system/model-preflight';
import {
  saveOfficialModelSettings,
  getSystemConfigOverview,
} from '#modules/system/system-config';
import type { AdminModelPoolNodeUpdateDto } from '@fateclaw/contracts/model-settings';
import { captureCapabilities } from '#modules/agent/capabilities';

isolatedDatabase('isolated model configuration preflight', (db) => {
  const node = (
    window: number,
    enabled = true,
  ): AdminModelPoolNodeUpdateDto => ({
    model_name: 'offline',
    display_name: 'node-' + window,
    pi_api: 'openai-completions',
    base_url: 'http://127.0.0.1:1/v1',
    enabled,
    context_window_tokens: window,
    weight: 1,
    api_key: 'test-do-not-copy',
  });
  it('estimates live schema and four distinct shapes, skips small nodes, and never starts a provider attempt', async () => {
    const result = await preflightModels([
      node(8192),
      node(128000),
      node(32000, false),
    ]);
    expect(result.ok).toBe(true);
    expect(result.checks.map((x) => x.label)).toEqual([
      '日常问候',
      '带盘解读',
      '结构化补问',
      '长对话',
    ]);
    expect(
      result.checks.every((c) => c.nodes.length === 2 && c.nodes[1].fits),
    ).toBe(true);
    expect(result.checks[3].nodes[0].fits).toBe(false);
    expect(result.checks[3].retained).toBe(24);
    expect(JSON.stringify(result)).not.toMatch(/test-do-not-copy|127.0.0.1/);
    expect((await db().query('SELECT * FROM model_calls')).rowCount).toBe(0);
  });
  it('uses built-in instructions and compacts old history for constrained nodes', async () => {
    const caps = await captureCapabilities(db());
    const before = await preflightModels([node(32768)], caps);
    expect(before.ok).toBe(true);
    expect(before.checks[3].retained).toBeLessThan(24);
    const more = await preflightModels([node(32768)], {
      ...caps,
      skills: [
        {
          id: 'skill',
          revision: 'rev',
          checksum: 'test',
          generation: 'test',
          name: '试读',
          scope: '技能适用范围'.repeat(50),
          priority: 50,
        },
      ],
    });
    expect(more.checks[0].nodes[0].estimated).toBeGreaterThan(
      before.checks[0].nodes[0].estimated,
    );
  });
  it('blocks saving an ineligible pool even without the admin UI', async () => {
    const original = await getSystemConfigOverview();
    await expect(
      saveOfficialModelSettings({
        revision: original.revision,
        enabled: original.enabled,
        display_name: 'Check',
        thinking_level: 'off',
        nodes: [node(8192)],
        input_token_price_per_million_coins: 1,
        output_token_price_per_million_coins: 1,
      }),
    ).rejects.toThrow('上下文窗口');
    expect(await getSystemConfigOverview()).toEqual(original);
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
const { getPool } = vi.hoisted(() => ({ getPool: vi.fn() }));
vi.mock('#infrastructure/db-pool', () => ({
  getDbPool: getPool,
}));
import {
  bindLocalModelCredentials,
  getAdminModelKey,
  getPlatformModelRuntimeSettings,
  type PlatformModelRuntimeSettings,
  getPlatformModelSettings,
  savePlatformModelConfig,
} from '#infrastructure/repositories/config-repository';

const model = {
  id: 'node-a',
  model_key: 'provider-a',
  display_name: 'Provider A',
  enabled: true,
  pi_api: 'openai-responses',
  base_url: null,
  model_name: 'gpt-4.1',
  api_key_secret_key: 'synthetic-key-ref',
  extra_json: { context_window_tokens: null },
};
const snapshot = {
  pool: {
    primary_node_id: model.id,
    public_model_id: 'official',
    model_key: 'official',
    display_name: 'Pool',
    thinking_level: 'medium',
    input_token_price_per_million_coins: 2,
    output_token_price_per_million_coins: 8,
  },
  nodes: [
    {
      model,
      weight: 1,
      revision: 1,
      hasSecret: true,
      failureCount: 0,
      cooldownUntil: null,
    },
  ],
};
const nodeInput = {
  id: model.id,
  displayName: model.display_name,
  piApi: 'openai-responses' as const,
  baseUrl: null,
  modelName: 'gpt-4.1',
  contextWindowTokens: null,
  enabled: true,
  weight: 2,
};
const input = {
  displayName: 'Pool',
  thinkingLevel: 'low' as const,
  inputTokenPricePerMillionCoins: 2,
  outputTokenPricePerMillionCoins: 8,
  nodes: [nodeInput],
};
function poolWithSnapshots(current: unknown = snapshot) {
  const query = vi.fn(async (_sql: string, _params?: unknown[]) => ({
    rows: [current],
  }));
  const release = vi.fn();
  getPool.mockReturnValue({ query, connect: async () => ({ query, release }) });
  return { query, release };
}
beforeEach(() => vi.resetAllMocks());

describe('model pool repository', () => {
  it('rejects deleting the primary node even when a child node remains', async () => {
    const child = { ...snapshot.nodes[0], model: { ...model, id: 'node-b' } };
    const { query } = poolWithSnapshots({
      ...snapshot,
      pool: { ...snapshot.pool, primary_node_id: model.id },
      nodes: [...snapshot.nodes, child],
    });
    await expect(
      savePlatformModelConfig({
        ...input,
        nodes: [{ ...nodeInput, id: child.model.id }],
      }),
    ).rejects.toMatchObject({
      statusCode: 400,
      message: '主节点必须保留，可以编辑配置，不能删除',
    });
    expect(query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO system_secrets'),
      expect.anything(),
    );
  });

  it('uses metadata-only reads and one MVCC snapshot for all runtime connections and credentials', async () => {
    const { query } = poolWithSnapshots();
    expect(await getPlatformModelSettings()).toEqual(snapshot);
    expect(query.mock.calls[0][0]).not.toContain("'secretValue'");
    await getPlatformModelRuntimeSettings();
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][0]).toContain("'secretValue'");
  });
  function localNode() {
    const local = {
      ...snapshot,
      pool: { ...snapshot.pool, revision: 4 },
      nodes: [
        {
          ...snapshot.nodes[0],
          hasSecret: false,
          model: { ...model, api_key_secret_key: 'runtime:' + model.id },
        },
      ],
    };
    const mocks = poolWithSnapshots(local);
    const imported = [
      { ...local.nodes[0], secretValue: 'synthetic-private' },
    ] as PlatformModelRuntimeSettings['nodes'];
    bindLocalModelCredentials(getPool(), imported);
    return { ...mocks, local };
  }
  it('reads only the requested official node for the owner editor', async () => {
    const { query } = localNode();
    expect(await getAdminModelKey(model.id)).toEqual({
      revision: 4,
      api_key: 'synthetic-private',
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('node.model_config_id=$2'),
      ['default', model.id],
    );
    expect(await getAdminModelKey('removed')).toBeNull();
    expect(JSON.stringify(query.mock.calls)).not.toContain('synthetic-private');
  });
  it('returns an editable key from a local node without the other connection fields', async () => {
    poolWithSnapshots({
      ...snapshot,
      pool: { ...snapshot.pool, revision: 8 },
      nodes: [{ ...snapshot.nodes[0], secretValue: 'local-test-key' }],
    });
    expect(await getAdminModelKey(model.id)).toEqual({
      revision: 8,
      api_key: 'local-test-key',
    });
  });
  it('edits local model metadata through the normal writer and keeps the imported key in memory', async () => {
    const { query } = localNode();
    expect((await getPlatformModelSettings()).nodes[0]).toMatchObject({
      hasSecret: true,
    });
    const result = await savePlatformModelConfig({
      ...input,
      revision: 4,
      nodes: [{ ...nodeInput, modelName: 'updated-model' }],
    });
    expect(result.nodes[0]).not.toHaveProperty('secretValue');
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO official_model_configs'),
      expect.arrayContaining(['updated-model', 'runtime:node-a']),
    );
    expect(query).toHaveBeenCalledWith(
      'DELETE FROM provider_rates WHERE model_id=$1',
      [model.id],
    );
    expect(query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO system_secrets'),
      expect.anything(),
    );
    expect((await getPlatformModelRuntimeSettings()).nodes[0].secretValue).toBe(
      'synthetic-private',
    );
    expect(JSON.stringify(query.mock.calls)).not.toContain('synthetic-private');
    await expect(
      savePlatformModelConfig({ ...input, revision: 3 }),
    ).rejects.toThrow('配置已更新');
  });
  it('requires a separate local key when changing an imported connection', async () => {
    const { query, local } = localNode();
    const changed = { ...nodeInput, baseUrl: 'https://other.example' };
    await expect(
      savePlatformModelConfig({ ...input, nodes: [changed] }),
    ).rejects.toThrow('新的 API 密钥');
    await savePlatformModelConfig({
      ...input,
      nodes: [{ ...changed, secretValue: 'synthetic-local' }],
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO system_secrets'),
      ['official-model:node-a:secret', 'synthetic-local', 'admin'],
    );
    Object.assign(local.nodes[0].model, { base_url: changed.baseUrl });
    expect(
      (await getPlatformModelRuntimeSettings()).nodes[0].secretValue,
    ).toBeNull();
  });
  it('promotes an enabled model and rejects an unknown primary', async () => {
    const second = { ...snapshot.nodes[0], model: { ...model, id: 'node-b' } };
    const { query } = poolWithSnapshots({
      ...snapshot,
      nodes: [...snapshot.nodes, second],
    });
    const nodes = [nodeInput, { ...nodeInput, id: 'node-b' }];
    await expect(
      savePlatformModelConfig({ ...input, nodes, primaryNodeId: 'missing' }),
    ).rejects.toThrow('主节点');
    await savePlatformModelConfig({ ...input, nodes, primaryNodeId: 'node-b' });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('SET primary_node_id=$2'),
      ['default', 'node-b'],
    );
  });

  it('locks the pool, preserves omitted keys and commits all node and price updates together', async () => {
    const { query, release } = poolWithSnapshots();
    await savePlatformModelConfig(input);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE'), [
      'default',
    ]);
    expect(query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO system_secrets'),
      expect.anything(),
    );
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO official_model_pool_nodes'),
      [model.id, 2, false, 'default'],
    );
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE official_model_pool_settings'),
      ['Pool', 'low', 2, 8, model.id, 'default', true, null],
    );
    expect(query).toHaveBeenLastCalledWith('COMMIT');
    expect(release).toHaveBeenCalledOnce();
  });
  it('adds a node with its own credential reference and retains only submitted membership', async () => {
    const { query } = poolWithSnapshots();
    await savePlatformModelConfig({
      ...input,
      nodes: [
        ...input.nodes,
        {
          ...nodeInput,
          id: undefined,
          displayName: 'Provider B',
          modelName: 'other-model',
          secretValue: 'synthetic-new-key',
        },
      ],
    });
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO system_secrets'),
      [expect.stringMatching(/^official-model:/), 'synthetic-new-key', 'admin'],
    );
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM official_model_pool_nodes'),
      [[model.id, expect.any(String)], 'default'],
    );
  });
  it.each([
    { piApi: 'anthropic-messages' as const },
    { baseUrl: 'https://other.example/v1' },
    { authMode: 'claude_code_oauth_token' as const },
  ])(
    'requires a new key when a credential destination or authentication changes',
    async (patch) => {
      const { query } = poolWithSnapshots();
      await expect(
        savePlatformModelConfig({
          ...input,
          nodes: [{ ...nodeInput, ...patch }],
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(query).toHaveBeenLastCalledWith('ROLLBACK');
    },
  );
  it('rejects a node that was removed by another writer', async () => {
    const { query } = poolWithSnapshots();
    await expect(
      savePlatformModelConfig({
        ...input,
        nodes: [nodeInput, { ...nodeInput, id: 'removed' }],
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(query).toHaveBeenLastCalledWith('ROLLBACK');
  });

  it('preserves a saved OAuth mode when an unchanged node omits the optional auth mode', async () => {
    const { query } = poolWithSnapshots({
      ...snapshot,
      nodes: [
        {
          ...snapshot.nodes[0],
          model: {
            ...model,
            pi_api: 'anthropic-messages',
            extra_json: {
              auth_mode: 'claude_code_oauth_token',
              context_window_tokens: null,
            },
          },
        },
      ],
    });
    await savePlatformModelConfig({
      ...input,
      nodes: [{ ...nodeInput, piApi: 'anthropic-messages' }],
    });
    expect(query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO system_secrets'),
      expect.anything(),
    );
    expect(query).toHaveBeenLastCalledWith('COMMIT');
  });
  it('rejects enabling an unconfigured node without a key', async () => {
    poolWithSnapshots({
      ...snapshot,
      pool: { ...snapshot.pool, primary_node_id: null },
      nodes: [],
    });
    await expect(
      savePlatformModelConfig({
        ...input,
        nodes: [{ ...nodeInput, id: undefined }],
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
  it('rolls back connection, credential and membership changes if saving common prices fails', async () => {
    const { query, release } = poolWithSnapshots();
    const original = query.getMockImplementation()!;
    query.mockImplementation(async (sql, params) => {
      if (sql.includes('UPDATE official_model_pool_settings'))
        throw new Error('Synthetic failure');
      return original(sql, params);
    });
    await expect(
      savePlatformModelConfig({
        ...input,
        nodes: [{ ...nodeInput, secretValue: 'synthetic-key' }],
      }),
    ).rejects.toThrow('Synthetic failure');
    expect(query).not.toHaveBeenCalledWith('COMMIT');
    expect(query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(release).toHaveBeenCalledOnce();
  });
});

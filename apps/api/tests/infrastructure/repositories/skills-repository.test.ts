import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetDbPool } = vi.hoisted(() => ({ mockGetDbPool: vi.fn() }));
vi.mock('#infrastructure/db-pool', () => ({
  getDbPool: mockGetDbPool,
}));

import {
  getResolvedEnabledOfficialSkillNames,
  seedOfficialSkills,
} from '#infrastructure/repositories/skill-catalog-repository';

interface QueryCall {
  sql: string;
  params?: unknown[];
}

function createMockPool(rows: unknown[] = []) {
  const calls: QueryCall[] = [];
  const clientCalls: QueryCall[] = [];
  const client = {
    async query(sql: string, params?: unknown[]) {
      clientCalls.push({ sql, params });
      return { rows };
    },
    release: vi.fn(),
  };
  const pool = {
    async query(sql: string, params?: unknown[]) {
      calls.push({ sql, params });
      return { rows };
    },
    async connect() {
      return client;
    },
  };
  mockGetDbPool.mockReturnValue(pool);
  return { calls, clientCalls, client };
}

describe('skills repository official skill settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('seeds all chart tools in one query without altering existing switches', async () => {
    const { calls } = createMockPool();
    await seedOfficialSkills(['bazi', 'ziwei']);
    expect(calls).toHaveLength(1);
    expect(calls[0].params).toEqual([['bazi', 'ziwei']]);
    expect(calls[0].sql).toContain('ON CONFLICT (skill_name) DO NOTHING');
    expect(calls[0].sql).not.toContain('DELETE');
  });

  it('skips seeding when the official skill list is empty', async () => {
    const { calls, clientCalls } = createMockPool();

    await seedOfficialSkills([]);

    expect(calls).toEqual([]);
    expect(clientCalls).toEqual([]);
  });

  it('resolves official skill enablement from global switches', async () => {
    const { calls } = createMockPool([{ skill_name: 'bazi' }]);

    await expect(
      getResolvedEnabledOfficialSkillNames('user-1'),
    ).resolves.toEqual(['bazi']);

    expect(calls[0]?.sql).toContain('globally_enabled = true');
    expect(calls[0]?.sql).not.toContain('user_skills');
    expect(calls[0]?.params).toBeUndefined();
  });

  it('resolves anonymous official skill enablement from global switches', async () => {
    const { calls } = createMockPool([{ skill_name: 'ziwei' }]);

    await expect(getResolvedEnabledOfficialSkillNames()).resolves.toEqual([
      'ziwei',
    ]);

    expect(calls[0]?.sql).toContain('globally_enabled = true');
    expect(calls[0]?.sql).not.toContain('default_enabled');
    expect(calls[0]?.params).toBeUndefined();
  });
});

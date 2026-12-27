import { createPiResourceLoader } from '#agent/pi-runtime/resource-loader';
import { DEFAULT_AGENT_PROFILE } from '@fateclaw/contracts/agent';
import type { ContainerInput } from '#agent/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequestScope } from '#agent/request-scope';
import { officialKnowledgeTools } from '#agent/pi-runtime/tools/official-knowledge';
const query = vi.hoisted(() => vi.fn());
vi.mock('#agent/agent-db', () => ({ getAgentDbPool: () => ({ query }) }));
function setup() {
  const tools = officialKnowledgeTools(
    { requestScope: createRequestScope(), recordExecution: vi.fn() },
    {
      requestId: 'turn',
      executionId: 'run',
      accountId: 'account',
      skills: ['a', 'b'].map((id) => ({
        id,
        name: id,
        revision: 'pinned',
        generation: 'generation',
        scope: '',
        priority: 10,
        checksum: 'digest',
      })),
    },
  );
  return async (
    name: string,
    path: string,
    opts: { query?: string; offset?: number } = {},
  ) => {
    const result = await tools
      .find((tool) => tool.name === name)!
      .execute(
        'test',
        { path, ...opts },
        undefined,
        undefined,
        undefined as never,
      );
    return result.details as { isError: boolean; output: string };
  };
}
beforeEach(() =>
  query
    .mockReset()
    .mockResolvedValue({ rows: [{ path: 'SKILL.md', body: '正文' }] }),
);
describe('official skill tools', () => {
  it.each([
    'SKILL.md',
    'K0/SKILL.md',
    'K3/SKILL.md',
    'K1/../SKILL.md',
    'K1/./SKILL.md',
    'K1//SKILL.md',
    'K1/docs.py',
    '/tmp/SKILL.md',
  ])('rejects %s without touching storage', async (path) => {
    expect((await setup()('read', path)).isError).toBe(true);
    expect(query).not.toHaveBeenCalled();
  });
  it('requires a successful entry read in this turn for this skill', async () => {
    const run = setup();
    query.mockResolvedValueOnce({ rows: [] });
    expect((await run('read', 'K1/SKILL.md')).isError).toBe(true);
    expect((await run('read', 'K1/docs/test.md')).isError).toBe(true);
    expect((await run('read', 'K1/SKILL.md')).isError).toBe(false);
    expect((await run('read', 'K2/docs/test.md')).isError).toBe(true);
    expect((await run('read', 'K1/docs/test.md')).isError).toBe(false);
    expect((await setup()('read', 'K1/docs/test.md')).isError).toBe(true);
    expect(query).toHaveBeenCalledTimes(3);
  });
  it('caps each response and resumes a long document at the next character', async () => {
    const run = setup();
    query.mockResolvedValue({
      rows: [{ path: 'SKILL.md', body: '甲'.repeat(16000) + '末尾' }],
    });
    const first = await run('read', 'K1/SKILL.md');
    expect(first.output).toContain('offset=16001');
    expect(first.output).not.toContain('末尾');
    expect(
      (await run('read', 'K1/SKILL.md', { offset: 16001 })).output,
    ).toContain('末尾');
    expect((await run('read', 'K1/SKILL.md', { offset: 16003 })).isError).toBe(
      true,
    );
  });
  it('bounds literal searches, with no access to unopened skills', async () => {
    const run = setup();
    await run('read', 'K1/SKILL.md');
    expect(
      (await run('grep', 'K2/SKILL.md', { query: '关键词' })).isError,
    ).toBe(true);
    for (const term of ['  ', '甲'.repeat(101)])
      expect((await run('grep', 'K1/SKILL.md', { query: term })).isError).toBe(
        true,
      );
    query.mockResolvedValueOnce({
      rows: [{ path: 'docs/中文.md', body: 'a+b' }],
    });
    expect(
      (await run('grep', 'K1/SKILL.md', { query: ' a+b ' })).output,
    ).toContain('K1/docs/中文.md');
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[1][1]).toEqual([
      'turn',
      'run',
      'account',
      'a',
      'generation',
      'pinned',
      'digest',
      'SKILL.md',
      'a+b',
      'a',
    ]);
  });
  it('isolates a failed read and leaves the other entry usable', async () => {
    const run = setup();
    query.mockRejectedValueOnce(new Error('database unavailable'));
    const failed = await run('read', 'K1/SKILL.md');
    expect(failed.isError).toBe(true);
    expect(failed.output).not.toContain('database');
    expect((await run('read', 'K2/SKILL.md')).output).toContain('正文');
  });
});

it('uses the owner profile and a directory without injecting hardcoded interpretation tables or discovering local skills', () => {
  const profile = {
    ...DEFAULT_AGENT_PROFILE,
    identity: '站长设定的角色',
    style: '独立风格',
  };
  const loader = createPiResourceLoader({
    containerInput: {
      accountId: 'web:reader',
      capabilities: {
        profile,
        skills: [
          {
            name: '解读方法',
            scope: '适用于测试',
            id: 's',
            checksum: 'c',
            revision: 'v',
            generation: 'g',
            priority: 30,
          },
        ],
        charts: [],
      },
    } as ContainerInput,
  });
  expect(loader.getSystemPrompt()).toContain(profile.identity);
  expect(loader.getSystemPrompt()).toContain(profile.style);
  expect(loader.getSystemPrompt()).not.toContain(
    DEFAULT_AGENT_PROFILE.identity,
  );
  expect(loader.getSystemPrompt()).not.toContain('六十甲子纳音');
  expect(loader.getSkills().skills).toEqual([]);
  expect(loader.getAppendSystemPrompt().join(' ')).toContain(
    'K1/SKILL.md · 解读方法 · 适用于测试',
  );
});

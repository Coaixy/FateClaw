import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequestScope } from '#agent/request-scope';
import { officialKnowledgeTools } from '#agent/pi-runtime/tools/official-knowledge';
import { createSkillSearch } from '#agent/pi-runtime/tools/skill-search';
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
  it('finds everyday topics across books, paginates all matches and only opens the exact hits', async () => {
    const requestScope = createRequestScope();
    requestScope.shared = true;
    const skills = ['甲', '乙'].map((name) => ({
      id: name,
      name,
      revision: 'v1',
      generation: 'g',
      checksum: 'c',
      priority: 50,
      scope: '',
    }));
    const load = vi.fn(async () => [
      {
        id: '甲',
        files: Array.from({ length: 26 }, (_, i) => ({
          path: 'docs/' + i + '.md',
          content: '# 例' + i + '\n提到财帛',
        })),
      },
      {
        id: '乙',
        files: [
          {
            path: 'money.md',
            content: '# 求财\n## 占借财\n借款举例\n## 占讨债\n应收举例',
          },
          { path: 'secret.md', content: '别的章节' },
        ],
      },
      { id: '撤下', files: [{ path: 'hidden.md', content: '# 财运\n不显示' }] },
    ]);
    const used = new Set<string>();
    const search = createSkillSearch(skills, load, used, []);
    const progress = vi.fn();
    expect(await search.suggest('你好', progress)).toBe('');
    expect(load).not.toHaveBeenCalled();
    expect(progress).not.toHaveBeenCalled();
    const initial = await search.suggest('财运', progress);
    expect(initial).toContain('K2/money.md');
    expect(initial).not.toMatch(/hidden|别的章节/);
    expect(used).toEqual(new Set(['甲', '乙']));
    const readReference = vi.fn(async () => [
      { path: 'money.md', body: '原文' },
    ]);
    const [read, grep] = officialKnowledgeTools(
      { requestScope, recordExecution: vi.fn() },
      {
        accountId: 'a',
        requestId: 'r',
        executionId: 'e',
        skills,
        search,
        readReference,
      },
    );
    const invoke = async (tool: typeof read, args: object) =>
      (
        await tool.execute(
          'call',
          args as never,
          undefined,
          undefined,
          undefined as never,
        )
      ).details as { isError: boolean; output: string };
    expect((await invoke(read, { path: 'K2/secret.md' })).isError).toBe(true);
    expect(readReference).not.toHaveBeenCalled();
    expect((await invoke(read, { path: 'K2/money.md' })).output).toContain(
      '原文',
    );
    expect(readReference).toHaveBeenCalledWith(
      skills[1],
      'money.md',
      undefined,
    );
    const first = await invoke(grep, { query: '财运' });
    const second = await invoke(grep, { query: '财运', page: 2 });
    const paths = [
      ...(first.output + '\n' + second.output).matchAll(/> (K\d+\/\S+\.md) ·/g),
    ].map((m) => m[1]);
    expect(new Set(paths).size).toBe(27);
    expect(paths[0]).toBe('K2/money.md');
    expect(await search.suggest('对方欠的钱怎么追回来', progress)).toContain(
      '占讨债',
    );
    expect(await search.suggest('我能借钱吗', progress)).toContain('占借财');
  });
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

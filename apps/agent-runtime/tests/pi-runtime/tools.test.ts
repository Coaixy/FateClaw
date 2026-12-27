import { buildSessionBoardDetail } from '#agent/pi-runtime/tools/session-board-tool';
import { describe, expect, it, vi } from 'vitest';
import { createRequestScope } from '#agent/request-scope';
import type { SessionBoardContext } from '#agent/types';
import { createPiCustomTools } from '#agent/pi-runtime/tools';
import type { CreatePiToolsOptions } from '#agent/pi-runtime/tools';

const DEFAULT_PI_TOOL_NAMES = [
  'get_current_time',
  'get_ganzhi_by_datetime',
  'reverse_ganzhi',
  'read_soul',
  'edit_soul',
];

function createSessionBoardFixtures(): SessionBoardContext[] {
  return [
    {
      sourceMessageId: 'msg-board-1',
      source: 'official_paipan',
      skill: 'bazi-paipan',
      artifactTitle: '八字排盘',
      promptText: '当前选中八字盘面正文',
      artifactData: { bazi: '甲子 乙丑 丙寅 丁卯' },
      createdAt: '2026-04-25T06:00:00.000Z',
      isCurrent: true,
    },
    {
      sourceMessageId: 'msg-board-2',
      source: 'user_pasted_board',
      skill: 'user-pasted-board::八字',
      artifactTitle: '自贴盘面: 八字',
      promptText: '用户自贴盘面正文',
      artifactData: { category: '八字', content: '用户自贴盘面正文' },
      createdAt: '2026-04-26T06:00:00.000Z',
      isCurrent: false,
    },
  ];
}

function createTools(
  overrides: Partial<CreatePiToolsOptions> = {},
): ReturnType<typeof createPiCustomTools> {
  let soulContent = '用户 Soul：喜欢简洁结论。';
  const soulStore = overrides.soulStore ?? {
    read: vi.fn(async () => soulContent),
    canEdit: vi.fn(async () => true),
    update: vi.fn(async (_accountId: string, content: string) => {
      soulContent = content;
      return true;
    }),
  };
  return createPiCustomTools({
    requestScope: createRequestScope(),
    accountId: 'web:user-1',
    soulStore,
    recordExecution: vi.fn(),
    ...overrides,
  });
}

describe('createPiCustomTools', () => {
  it('exposes deterministic time tools when no readable skills are present', () => {
    const tools = createTools();

    expect(tools.map((tool) => tool.name)).toEqual(DEFAULT_PI_TOOL_NAMES);
  });

  it('omits edit_soul when conversation Soul edits are disabled', () => {
    const tools = createTools({ soulEditEnabled: false });

    expect(tools.map((tool) => tool.name)).toEqual([
      'get_current_time',
      'get_ganzhi_by_datetime',
      'reverse_ganzhi',
      'read_soul',
    ]);
  });

  it('returns current time in the requested timezone', async () => {
    const recordExecution = vi.fn();
    const tools = createTools({
      recordExecution,
      now: () => new Date('2026-04-25T06:00:00.000Z'),
    });
    const timeTool = tools.find((tool) => tool.name === 'get_current_time')!;

    const result = await timeTool.execute(
      'time-1',
      { timezone: 'Asia/Shanghai' },
      undefined,
      undefined,
      undefined as never,
    );

    expect(result.details).toMatchObject({
      isError: false,
      timezone: 'Asia/Shanghai',
      iso: '2026-04-25T06:00:00.000Z',
      unixMs: 1777096800000,
      local: '2026-04-25 14:00:00',
    });
    expect(recordExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        invocation: expect.objectContaining({ toolName: 'get_current_time' }),
        isError: false,
      }),
    );
  });

  it('can include current calendar and ganzhi details in current time', async () => {
    const tools = createTools({
      recordExecution: vi.fn(),
      now: () => new Date('2026-04-25T06:00:00.000Z'),
    });
    const timeTool = tools.find((tool) => tool.name === 'get_current_time')!;

    const result = await timeTool.execute(
      'time-calendar-1',
      { timezone: 'Asia/Shanghai', includeCalendar: true },
      undefined,
      undefined,
      undefined as never,
    );

    expect(result.details).toMatchObject({
      isError: false,
      local: '2026-04-25 14:00:00',
      includeCalendar: true,
      calendar: {
        solar: '2026年4月25日 14:00:00',
        lunar: '农历丙午年三月初九辛未时',
        ganzhi: {
          eightChar: '丙午 壬辰 己巳 辛未',
        },
      },
    });
  });

  it('calculates ganzhi pillars for a Gregorian datetime', async () => {
    const tools = createTools({
      recordExecution: vi.fn(),
    });
    const ganzhiTool = tools.find(
      (tool) => tool.name === 'get_ganzhi_by_datetime',
    )!;

    const result = await ganzhiTool.execute(
      'ganzhi-1',
      { year: 2026, month: 4, day: 25, hour: 14 },
      undefined,
      undefined,
      undefined as never,
    );

    expect(result.details).toMatchObject({
      isError: false,
      solar: '2026年4月25日 14:00:00',
      lunar: '农历丙午年三月初九辛未时',
      calendar: {
        gregorian: {
          year: 2026,
          month: 4,
          day: 25,
          hour: 14,
        },
        lunarDate: {
          year: 2026,
          month: 3,
          day: 9,
          isLeapMonth: false,
        },
      },
      ganzhi: {
        year: '丙午',
        month: '壬辰',
        day: '己巳',
        hour: '辛未',
        eightChar: '丙午 壬辰 己巳 辛未',
      },
    });
  });

  it('converts a lunar datetime before calculating ganzhi pillars', async () => {
    const tools = createTools({
      recordExecution: vi.fn(),
    });
    const ganzhiTool = tools.find(
      (tool) => tool.name === 'get_ganzhi_by_datetime',
    )!;

    const result = await ganzhiTool.execute(
      'ganzhi-lunar-1',
      {
        inputCalendar: 'lunar',
        year: 2026,
        month: 3,
        day: 9,
        hour: 14,
      },
      undefined,
      undefined,
      undefined as never,
    );

    expect(result.details).toMatchObject({
      isError: false,
      input: {
        inputCalendar: 'lunar',
        isLeapMonth: false,
      },
      solar: '2026年4月25日 14:00:00',
      lunar: '农历丙午年三月初九辛未时',
      calendar: {
        gregorian: {
          year: 2026,
          month: 4,
          day: 25,
          hour: 14,
        },
      },
      ganzhi: {
        eightChar: '丙午 壬辰 己巳 辛未',
      },
    });
  });

  it('reverses four-pillar ganzhi to matching Gregorian datetimes', async () => {
    const tools = createTools({
      recordExecution: vi.fn(),
    });
    const reverseTool = tools.find((tool) => tool.name === 'reverse_ganzhi')!;

    const result = await reverseTool.execute(
      'reverse-1',
      {
        year: '丙午',
        month: '壬辰',
        day: '己巳',
        hour: '辛未',
        startYear: 2026,
        endYear: 2026,
      },
      undefined,
      undefined,
      undefined as never,
    );

    expect(result.details).toMatchObject({
      isError: false,
      mode: 'eight_char',
      total: 1,
      truncated: false,
      matches: [
        {
          solar: '2026年4月25日 14:00:00',
          year: 2026,
          month: 4,
          day: 25,
          hour: 14,
        },
      ],
    });
  });

  it('reads and edits the single Dashboard Soul with hash protection', async () => {
    let soulContent = '用户 Soul：喜欢简洁结论。';
    const soulStore = {
      read: vi.fn(async () => soulContent),
      canEdit: vi.fn(async () => true),
      update: vi.fn(async (_accountId: string, content: string) => {
        soulContent = content;
        return true;
      }),
    };
    const tools = createTools({
      soulStore,
      userMessage: '帮我记住：以后叫我阿七，回答更直接。',
      recordExecution: vi.fn(),
    });
    const readSoul = tools.find((tool) => tool.name === 'read_soul')!;
    const editSoul = tools.find((tool) => tool.name === 'edit_soul')!;
    const newSoul = '用户 Soul：喜欢简洁结论。\n称呼用户为阿七。';

    const read = await readSoul.execute(
      'soul-read-1',
      {},
      undefined,
      undefined,
      undefined as never,
    );
    const baseHash = (read.details as { sha256: string }).sha256;
    const edit = await editSoul.execute(
      'soul-edit-1',
      {
        baseHash,
        newContent: newSoul,
        reason: '用户明确要求记住称呼和回答风格',
      },
      undefined,
      undefined,
      undefined as never,
    );

    expect(read.details).toMatchObject({
      isError: false,
      content: '用户 Soul：喜欢简洁结论。',
      charCount: '用户 Soul：喜欢简洁结论。'.length,
    });
    expect(edit.details).toMatchObject({
      isError: false,
      previousHash: baseHash,
      charCount: newSoul.length,
    });
    expect(soulStore.update).toHaveBeenCalledWith(
      'web:user-1',
      newSoul,
      baseHash,
    );
  });

  it('reports a conflict when Soul changes after the tool preflight read', async () => {
    const soulStore = {
      read: vi.fn(async () => 'original'),
      canEdit: vi.fn(async () => true),
      update: vi.fn(async () => false),
    };
    const tools = createTools({ soulStore });
    const read = await tools
      .find((tool) => tool.name === 'read_soul')!
      .execute('read', {}, undefined, undefined, undefined as never);
    const baseHash = (read.details as { sha256: string }).sha256;
    const result = await tools
      .find((tool) => tool.name === 'edit_soul')!
      .execute(
        'edit',
        {
          baseHash,
          newContent: 'replacement',
          reason: 'User requested update',
        },
        undefined,
        undefined,
        undefined as never,
      );
    expect(result.details).toMatchObject({ isError: true });
    expect(result.details).not.toHaveProperty('newHash');
  });

  it('rejects Soul edits without baseHash or with a stale hash', async () => {
    let soulContent = '用户 Soul：喜欢简洁结论。';
    const soulStore = {
      read: vi.fn(async () => soulContent),
      canEdit: vi.fn(async () => true),
      update: vi.fn(async (_accountId: string, content: string) => {
        soulContent = content;
        return true;
      }),
    };
    const missingHashTools = createTools({
      soulStore,
      userMessage: '今天聊点别的',
      recordExecution: vi.fn(),
    });
    const missingHashEdit = missingHashTools.find(
      (tool) => tool.name === 'edit_soul',
    )!;

    const missingHash = await missingHashEdit.execute(
      'soul-edit-missing-hash',
      {
        baseHash: '',
        newContent: '随手覆盖',
        reason: '模型自行总结',
      },
      undefined,
      undefined,
      undefined as never,
    );

    const intentTools = createTools({
      soulStore,
      userMessage: '把我的记忆改一下',
      recordExecution: vi.fn(),
    });
    const staleEdit = intentTools.find((tool) => tool.name === 'edit_soul')!;
    const stale = await staleEdit.execute(
      'soul-edit-stale',
      {
        baseHash: 'stale',
        newContent: '新 Soul',
        reason: '用户要求修改记忆',
      },
      undefined,
      undefined,
      undefined as never,
    );

    expect(missingHash.details).toMatchObject({
      isError: true,
      error: expect.stringContaining('缺少 baseHash'),
    });
    expect(stale.details).toMatchObject({
      isError: true,
      error: expect.stringContaining('baseHash 与当前 Soul 不一致'),
    });
    expect(soulStore.update).not.toHaveBeenCalled();
  });

  it('keeps the compact creation receipt distinct from full engine data on a detail read', () => {
    const board = {
      ...createSessionBoardFixtures()[0],
      artifactData: {
        lines: Array.from({ length: 180 }, (_, position) => ({
          position,
          value: '动',
        })),
      },
    };
    // A large UI object fits in the detail budget only without indentation.
    expect(JSON.stringify(board.artifactData, null, 2).length).toBeGreaterThan(
      8000,
    );
    const saved = buildSessionBoardDetail(board, 0, 'created');
    expect(saved).toMatchObject({
      index: 1,
      promptText: board.promptText,
      hasArtifactData: true,
    });
    expect(saved).not.toHaveProperty('preview');
    expect(saved).not.toHaveProperty('artifactData');
    const detail = buildSessionBoardDetail(board, 0);
    expect(detail).toMatchObject({
      artifactDataTruncated: false,
      artifactData: board.artifactData,
    });
    expect(
      buildSessionBoardDetail({ ...board, promptText: '' }, 0, 'created')
        .artifactData,
    ).toEqual(board.artifactData);
  });

  it('pages old boards without renumbering and exposes the remainder of long chart results', async () => {
    const source = Array.from({ length: 17 }, (_, i) => ({
      ...createSessionBoardFixtures()[0],
      sourceMessageId: 'board-' + i,
      promptText: '中'.repeat(4000) + '尾页',
    }));
    const tool = createTools({
      sessionBoards: source,
      recordExecution: vi.fn(),
    }).find((t) => t.name === 'get_session_board')!;
    const run = async (args: object) =>
      (
        await tool.execute(
          'read',
          args,
          undefined,
          undefined,
          undefined as never,
        )
      ).details;
    expect(await run({ mode: 'list' })).toMatchObject({
      total: 17,
      nextPage: 2,
    });
    expect(await run({ mode: 'list', page: 2 })).toMatchObject({
      boards: expect.arrayContaining([
        expect.objectContaining({ index: 13, sourceMessageId: 'board-12' }),
      ]),
    });
    expect(await run({ mode: 'detail', index: 13, page: 2 })).toMatchObject({
      board: { promptText: '尾页', sourceMessageId: 'board-12' },
    });
  });
  it('adds one session board tool for listing and reading visible boards', async () => {
    const recordExecution = vi.fn();
    const tools = createTools({
      sessionBoards: createSessionBoardFixtures(),
      recordExecution,
    });

    expect(tools.map((tool) => tool.name)).toEqual([
      ...DEFAULT_PI_TOOL_NAMES,
      'get_session_board',
    ]);

    const boardTool = tools.find((tool) => tool.name === 'get_session_board')!;
    const listResult = await boardTool.execute(
      'board-list',
      { mode: 'list' },
      undefined,
      undefined,
      undefined as never,
    );
    const detailResult = await boardTool.execute(
      'board-detail',
      { mode: 'detail', index: 2 },
      undefined,
      undefined,
      undefined as never,
    );
    const missingResult = await boardTool.execute(
      'board-missing',
      { mode: 'detail', sourceMessageId: 'missing' },
      undefined,
      undefined,
      undefined as never,
    );

    expect(listResult.details).toMatchObject({
      isError: false,
      mode: 'list',
      total: 2,
      boards: [
        {
          index: 1,
          sourceMessageId: 'msg-board-1',
          skill: 'bazi-paipan',
          isCurrent: true,
          preview: '当前选中八字盘面正文',
          hasArtifactData: true,
        },
        {
          index: 2,
          sourceMessageId: 'msg-board-2',
          skill: 'user-pasted-board::八字',
          isCurrent: false,
          preview: '用户自贴盘面正文',
          hasArtifactData: true,
        },
      ],
    });
    expect(detailResult.details).toMatchObject({
      isError: false,
      mode: 'detail',
      board: {
        index: 2,
        sourceMessageId: 'msg-board-2',
        promptText: '用户自贴盘面正文',
        artifactData: {
          category: '八字',
          content: '用户自贴盘面正文',
        },
      },
    });
    expect(missingResult.details).toMatchObject({
      isError: true,
      error: '未找到 sourceMessageId=missing 的盘面。',
    });
    expect(recordExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        invocation: expect.objectContaining({ toolName: 'get_session_board' }),
        isError: false,
      }),
    );
    expect(recordExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        invocation: expect.objectContaining({ id: 'board-missing' }),
        isError: true,
      }),
    );
  });

  it('does not expose FateClaw deterministic or legacy domain-specific tools as Pi custom tools', () => {
    const tools = createTools({
      recordExecution: vi.fn(),
    });

    const legacyToolNames = [
      'prepare_xuanxue_interpretation',
      'list_knowledge_sections',
      'read_knowledge_section',
    ];
    expect(tools.map((tool) => tool.name)).not.toEqual(
      expect.arrayContaining([
        ...legacyToolNames,
        'bazi_paipan',
        'iching_paipan',
        'jingzhan_paipan',
        'qimen_paipan',
        'ziwei_paipan',
      ]),
    );
  });
});

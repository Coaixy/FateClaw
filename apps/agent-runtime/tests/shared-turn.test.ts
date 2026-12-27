import { turnReads } from '#agent/pi-runtime/turn-reads';
import { prepareTurnBoard } from '#agent/pi-runtime/turn-board';
import { withFigureIntroduction } from '#agent/pi-runtime/answer';
import type { AgentEvent } from '@earendil-works/pi-agent-core';
import type { TurnHost, TurnRequest } from '@fateclaw/contracts/agent';
import { describe, expect, it, vi } from 'vitest';
import { turnEvents } from '#agent/shared-turn';
import {
  questionBlockReason,
  turnInstructions,
} from '#agent/pi-runtime/turn-prompt';
import { createQuestionTool } from '#agent/pi-runtime/question-tool';
import { createRequestScope } from '#agent/request-scope';
import { completePiToolExecution } from '#agent/pi-runtime/tools/tool-execution';

function turn(userMessage: string): TurnRequest {
  return {
    requestId: 'turn',
    executionId: 'run',
    accountId: 'web:a',
    ownerUserId: 'a',
    sessionId: 'session-x',
    userMessageId: 'm',
    inputKind: 'normal',
    userMessage,
    history: [],
    capabilities: {
      charts: ['iching-paipan'],
      skills: [],
    },
    memoryScope: {
      ownerUserId: 'a',
      actorKey: 'user:a',
      subjectId: 'self:a',
      contextAudience: '',
      audienceKey: 'user:a',
      scopeId: 'a',
      epoch: 1,
      contextGeneration: 0,
      learningEnabled: false,
      recallEnabled: false,
      chatEditingEnabled: false,
    },
    llmRuntime: {} as TurnRequest['llmRuntime'],
  };
}

function signals() {
  const controller = new AbortController();
  const host = {
    signal: controller.signal,
    publish: vi.fn(),
    progress: vi.fn(),
    paipan: vi.fn(),
    memory: vi.fn(),
    visualization: vi.fn(),
    beforeModel: vi.fn(),
    afterModel: vi.fn(),
  } satisfies TurnHost;
  return { controller, host };
}
describe('shared agent round', () => {
  it('binds emphasis to the official board actually read and leaves multi-board answers unbound', () => {
    const { host } = signals();
    const request = turn('看原盘');
    request.sessionBoardContexts = ['a', 'b'].map((id, i) => ({
      sourceMessageId: id,
      isCurrent: !i,
      source: 'official_paipan' as const,
      skill: 'iching-paipan',
      promptText: 'private-board',
    }));
    const events = turnEvents(request, host, {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    });
    const read = (id: string, failed = false) =>
      events.emit({
        type: 'tool_execution_end',
        toolName: 'get_session_board',
        toolCallId: id,
        isError: failed,
        result: {
          details: {
            mode: 'detail',
            board: { sourceMessageId: id, promptText: 'private-board' },
          },
        },
      } as AgentEvent);
    expect(events.reading()).toEqual({
      format: 'ink-v1',
      userMessageId: 'm',
      boardMessageId: 'a',
    });
    read('b', true);
    read('not-in-this-session');
    expect(events.reading().boardMessageId).toBe('a');
    read('b');
    expect(events.reading().boardMessageId).toBe('b');
    events.emit({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', delta: '**三爻**' },
    } as AgentEvent);
    read('a');
    expect(events.reading().boardMessageId).toBeUndefined();
    events.close();
    expect(
      host.publish.mock.calls.find(([e]) => e.type === 'assistant_delta')?.[0],
    ).toMatchObject({ reading: { boardMessageId: 'b' } });
    expect(JSON.stringify(host.publish.mock.calls)).not.toContain(
      'private-board',
    );
  });
  it('does not link to a pasted chart or quote an answer form as free text', () => {
    const { host } = signals();
    const request = turn('已有盘');
    request.inputKind = 'user_pasted_board';
    request.sessionBoardContexts = [
      {
        sourceMessageId: 'a',
        isCurrent: true,
        source: 'user_pasted_board',
        skill: 'iching-paipan',
        promptText: '',
      },
    ];
    const events = turnEvents(request, host, {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    });
    expect(events.reading()).toEqual({ format: 'ink-v1' });
    events.close();
    request.inputKind = 'normal';
    request.questionReply = [{ title: '起卦？', answer: '不需要' }];
    const form = turnEvents(request, host, {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    });
    expect(form.reading().userMessageId).toBeUndefined();
    form.close();
  });
  it('publishes visible answer deltas and action transitions without raw reasoning, file names or arguments', () => {
    const { controller, host } = signals();
    const events = turnEvents(turn('六爻'), host, {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    });
    const emit = (event: unknown) => events.emit(event as AgentEvent);
    const delta = (type: string, text: string) =>
      emit({
        type: 'message_update',
        assistantMessageEvent: { type, delta: text },
      });
    emit({ type: 'turn_start' });
    delta('thinking_start', '');
    delta('thinking_delta', 'internal-work');
    delta('thinking_delta', 'internal-work');
    delta('thinking_end', '');
    delta('text_delta', '看');
    delta('text_delta', '原盘');
    emit({
      type: 'tool_execution_start',
      toolCallId: '1',
      toolName: 'read',
      args: { path: 'private-file' },
    });
    emit({
      type: 'tool_execution_end',
      toolCallId: '1',
      toolName: 'read',
      result: { body: 'internal-body' },
    });
    controller.abort();
    delta('text_delta', 'stale-response');
    events.close();
    const output = host.publish.mock.calls.map(([e]) => e);
    expect(
      output.filter((e) => e.type === 'tool_start').map((e) => e.toolName),
    ).toEqual(['consider_answer', 'read']);
    expect(output.find((e) => e.type === 'assistant_delta')).toMatchObject({
      snapshot: '看原盘',
    });
    expect(JSON.stringify([output, host.progress.mock.calls])).not.toMatch(
      /internal-body|internal-work|private-file|stale-response/,
    );
    expect(host.progress).toHaveBeenCalledTimes(4);
  });
  it('distinguishes a catalogue lookup from chart creation in the stream and saved progress', () => {
    const { host } = signals();
    const events = turnEvents(turn('有哪些排盘方法'), host, {
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
    });
    for (const mode of ['catalog', 'create']) {
      events.emit({
        type: 'tool_execution_start',
        toolCallId: mode,
        toolName: 'create_paipan',
        args: { mode, input: 'private-args' },
      });
      events.emit({
        type: 'tool_execution_end',
        toolCallId: mode,
        toolName: 'create_paipan',
        isError: false,
        result: { data: 'private-data' },
      });
    }
    events.close();
    const names = [
      'paipan_catalog',
      'paipan_catalog',
      'create_paipan',
      'create_paipan',
    ];
    expect(host.publish.mock.calls.map(([v]) => v.toolName)).toEqual(names);
    expect(host.progress.mock.calls.map(([v]) => v.metadata.tool_name)).toEqual(
      names,
    );
    expect(
      JSON.stringify([host.publish.mock.calls, host.progress.mock.calls]),
    ).not.toContain('private-');
  });
  it('does not accumulate raw tool transcripts on shared requests', () => {
    const scope = createRequestScope();
    scope.shared = true;
    const spy = vi.fn();
    const reply = completePiToolExecution({
      options: { requestScope: scope, recordExecution: spy },
      toolName: 'read',
      toolCallId: 'read-1',
      params: { path: 'x' },
      output: 'private',
      details: { output: 'private' },
      isError: false,
      startedAt: 0,
      traceType: 'test',
    });
    expect(reply.details.output).toBe('private');
    expect(spy).not.toHaveBeenCalled();
    expect(scope.transcript).toEqual([]);
    expect(scope.traceEvents).toEqual([]);
  });
  it('provides a catalogue on ordinary turns and only returns enabled methods', async () => {
    const { host } = signals();
    const request = turn('最近在准备复试，有点紧张');
    const board = prepareTurnBoard(request, host);
    expect(host.paipan).not.toHaveBeenCalled();
    expect(questionBlockReason(request)).toBeUndefined();
    host.paipan.mockResolvedValue({
      ok: true,
      mode: 'catalog',
      catalog: [{ skill: 'iching-paipan' }, { skill: 'other' }],
    });
    expect(await board.paipan({ mode: 'catalog' })).toEqual({
      ok: true,
      mode: 'catalog',
      catalog: [{ skill: 'iching-paipan' }],
    });
    expect(
      await board.paipan({
        mode: 'create',
        skill: 'bazi-paipan',
        input: {},
        toolCallId: 'disabled',
      }),
    ).toMatchObject({ ok: false, code: 'PAIPAN.SKILL_NOT_ENABLED' });
    expect(host.paipan).toHaveBeenCalledOnce();
  });
  it('reuses only identical rejected inputs, never a transient error or a corrected proposal', async () => {
    const { host } = signals();
    const request = turn('请帮我按生辰排八字');
    request.capabilities!.charts = ['bazi-paipan'];
    const board = prepareTurnBoard(request, host);
    const create = (id: string, input: Record<string, unknown>) =>
      board.paipan({
        mode: 'create',
        skill: 'bazi-paipan',
        input,
        toolCallId: id,
      });
    const invalid = {
      ok: false,
      code: 'PAIPAN.PARAM_INVALID',
      error: '时辰不正确',
    };
    const transient = {
      ok: false,
      code: 'PAIPAN.UNAVAILABLE',
      error: '暂时不可用',
    };
    host.paipan
      .mockResolvedValueOnce(invalid)
      .mockResolvedValueOnce(transient)
      .mockResolvedValueOnce({
        ok: true,
        mode: 'create',
        sessionId: request.sessionId,
        board: {
          sourceMessageId: 'corrected',
          source: 'official_paipan',
          skill: 'bazi-paipan',
          isCurrent: true,
          promptText: '八字',
        },
      });
    expect(await create('bad', { year: 1990, hour: 28 })).toEqual(invalid);
    expect(await create('same', { hour: 28, year: 1990 })).toEqual(invalid);
    expect(host.paipan).toHaveBeenCalledOnce();
    expect(await create('fixed', { year: 1990, hour: 12 })).toEqual(transient);
    expect(await create('fixed-again', { year: 1990, hour: 12 })).toMatchObject(
      { ok: true },
    );
    expect(host.paipan).toHaveBeenCalledTimes(3);
    expect(board.created?.sourceMessageId).toBe('corrected');
  });
  it('keeps the catalogue usable after creation, without repeating the actual operation or sending a form', async () => {
    const { host } = signals();
    const request = turn('请帮我按生辰排八字');
    request.capabilities!.charts = ['bazi-paipan'];
    host.paipan
      .mockResolvedValueOnce({
        ok: true,
        mode: 'create',
        sessionId: request.sessionId,
        board: {
          sourceMessageId: 'm1',
          source: 'official_paipan',
          skill: 'bazi-paipan',
          promptText: '盘面',
          isCurrent: true,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        mode: 'catalog',
        catalog: [{ skill: 'bazi-paipan' }],
      });
    const state = prepareTurnBoard(request, host);
    const op = {
      mode: 'create' as const,
      skill: 'bazi-paipan',
      input: {},
      toolCallId: 'a',
    };
    expect(await state.paipan(op)).toMatchObject({ ok: true, mode: 'create' });
    expect(questionBlockReason(request, state.created)).toContain('已经完成');
    expect(await state.paipan({ ...op, toolCallId: 'b' })).toMatchObject({
      ok: false,
      code: 'PAIPAN.CALL_CONFLICT',
    });
    expect(await state.paipan({ mode: 'catalog' })).toMatchObject({
      ok: true,
      mode: 'catalog',
    });
    expect(host.paipan).toHaveBeenCalledTimes(2);
  });
  it.each(['selected', 'pasted', 'empty'])(
    'cannot create with a read-only or empty chart set (%s)',
    async (kind) => {
      const { host } = signals();
      const request = turn('用略筮法起一卦，问财');
      if (kind === 'selected')
        request.sessionBoardContexts = [
          {
            sourceMessageId: 'm1',
            source: 'official_paipan',
            skill: 'iching-paipan',
            promptText: '盘面',
            selectedByUser: true,
            isCurrent: true,
          },
        ];
      if (kind === 'pasted') request.inputKind = 'user_pasted_board';
      if (kind === 'empty') request.capabilities!.charts = [];
      const state = prepareTurnBoard(
        {
          ...request,
          userMessage: kind === 'empty' ? '你好' : request.userMessage,
        },
        host,
      );
      expect(
        await state.paipan({
          mode: 'create',
          skill: 'iching-paipan',
          input: { method: 'dayan' },
          toolCallId: 'retry',
        }),
      ).toMatchObject({ ok: false });
      expect(host.paipan).not.toHaveBeenCalled();
    },
  );
  it('P01 P02 identifies the assistant and its contact capabilities', () => {
    const t = turn('你是谁');
    const systemPrompt = turnInstructions(t, '', [], 0);
    expect(systemPrompt).toContain('守义');
    expect(systemPrompt).toContain('理性、温和、直接');
    expect(systemPrompt).toContain('不能主动联系');
    expect(systemPrompt).not.toMatch(/Dashboard|Pi context|K1\//);
  });
  it.each([
    '起一个奇门盘',
    '六爻报数38和72',
    '随机给我一个六爻卦',
    '隨機給我一個六爻卦',
    '随机起卦是什么意思',
    '“随机给我一个六爻卦”',
    '随机给我一个六爻卦，先不要起卦',
    '确认，新建此盘',
    '<｜｜DSML｜｜ calls>',
    'Use the current time, please.',
  ])('does not plan, execute or block tools from free text: %s', (text) => {
    const { host } = signals();
    const request = turn(text);
    const state = prepareTurnBoard(request, host);
    expect(state.created).toBeUndefined();
    expect(host.paipan).not.toHaveBeenCalled();
    expect(questionBlockReason(request)).toBeUndefined();
    expect(turnInstructions(request, '', [], 0)).toEqual(
      turnInstructions(turn('你好'), '', [], 0),
    );
  });
  it('blocks the same answered field, not other fields or a different response', () => {
    const request = turn('转盘');
    request.questionReply = [{ title: '用哪种盘式？', answer: '转盘' }];
    expect(
      questionBlockReason(request, undefined, [
        { title: '用哪种盘式？', options: [] },
      ]),
    ).toContain('已经回答');
    expect(
      questionBlockReason(request, undefined, [
        { title: '具体哪一年？', options: [] },
      ]),
    ).toBeUndefined();
  });
  it('emits bounded native multi-choice questions and rejects a malformed form', async () => {
    const save = vi.fn();
    const ask = createQuestionTool(save);
    await ask.execute('a', {
      questions: [
        {
          title: '你想了解哪些方面？',
          multiple: true,
          options: ['时间', '变化'],
        },
      ],
    });
    expect(save.mock.calls[0][1][0]).toMatchObject({
      multiple: true,
      options: [{ label: '时间' }, { label: '变化' }],
    });
    await expect(
      ask.execute('b', {
        questions: [{ title: '你想了解哪些方面？', options: ['重复', '重复'] }],
      }),
    ).rejects.toThrow();
    expect(save).toHaveBeenCalledOnce();
  });
  it('retains conditional question metadata and rejects references to future answers', async () => {
    const save = vi.fn();
    const ask = createQuestionTool(save);
    const parent = { title: '你看哪一项？', options: ['学习', '工作'] };
    const child = { title: '哪个专业？', when: { question: 1, options: [1] } };
    await ask.execute('conditional', { questions: [parent, child] });
    expect(save.mock.calls[0][1][1]).toMatchObject(child);
    expect(save.mock.calls[0][0]).not.toContain('when');
    await expect(
      ask.execute('future', { questions: [child, parent] }),
    ).rejects.toThrow();
    expect(save).toHaveBeenCalledOnce();
  });
});

it('retains an introduction to a rendered chart without leaking tool inputs or internal blocks', () => {
  const ref = '```visualization\nvisualization-' + 'b'.repeat(64) + '\n```';
  const lead = '略筮法起得风雷益，三爻动，变风火家人。';
  const introduction = {
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: 'private' },
      { type: 'text', text: lead },
      {
        type: 'toolCall',
        name: 'render_visualization',
        id: 'plot',
        arguments: { raw: 'private' },
      },
    ],
  };
  const result = {
    role: 'toolResult',
    toolName: 'render_visualization',
    toolCallId: 'plot',
    isError: false,
    details: { saved: true, reference: ref },
  };
  const text = ref + '\n\n这样看的原因';
  const tail = { role: 'assistant', content: [{ type: 'text', text }] };
  expect(withFigureIntroduction([introduction, result, tail], text)).toBe(
    lead + '\n\n' + text,
  );
  expect(
    withFigureIntroduction([introduction, result, tail], text + lead),
  ).toBe(text + lead);
  expect(
    withFigureIntroduction(
      [introduction, { ...result, isError: true }, tail],
      text,
    ),
  ).toBe(text);
  expect(
    withFigureIntroduction(
      [introduction, { ...result, toolCallId: 'other' }, tail],
      text,
    ),
  ).toBe(text);
  expect(
    withFigureIntroduction(
      [introduction, { ...result, toolName: 'read' }, tail],
      text,
    ),
  ).toBe(text);
});

it('keeps split protocol markers out of turn deltas and assistant messages', () => {
  const { host } = signals();
  const events = turnEvents(turn('测试'), host, {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  });
  const raw =
    '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="create_paipan">userConfirmed';
  const emit = (v: unknown) => events.emit(v as AgentEvent);
  emit({ type: 'turn_start' });
  for (const delta of ['来自系统的结果', ...raw])
    emit({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', delta },
    });
  emit({
    type: 'turn_end',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: '来自系统的结果' + raw }],
      usage: { input: 1, output: 2, totalTokens: 3 },
    },
  });
  events.close();
  expect(
    host.publish.mock.calls
      .map(([e]) => e)
      .filter((e) => e.type === 'assistant_delta')
      .at(-1),
  ).toMatchObject({ snapshot: '来自系统的结果' });
  expect(events.invalidOutput()).toBe(true);
  expect(JSON.stringify(host.publish.mock.calls)).not.toMatch(
    /[<｜]|DSML|userConfirmed|assistant_message|create_paipan/,
  );
  expect(host.paipan).not.toHaveBeenCalled();
});

it('binds two selected sources without ever pointing the other board at a single line highlight', () => {
  const input = turn('对比');
  input.sessionBoardContexts = ['A', 'B'].map((id, i) => ({
    sourceMessageId: id,
    skill: 'qimen-paipan',
    promptText: id,
    source: 'official_paipan',
    isCurrent: i === 0,
    selectedByUser: true,
  }));
  const { host } = signals();
  const events = turnEvents(input, host, {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  });
  expect(events.reading().boardMessageIds).toEqual(['A', 'B']);
  expect(events.reading().boardMessageId).toBeUndefined();
  expect(turnInstructions(input, '', [], 0)).toContain('甲盘与乙盘');
});

it('does not rehydrate a repeated board or skill page and invalidates the board list after a draw', async () => {
  const reads = turnReads();
  const run = vi.fn(async () => ({
    content: [{ text: 'known' }],
    details: {},
  }));
  await reads.run('get_session_board', { mode: 'list' }, [], run);
  expect(
    await reads.run('get_session_board', { mode: 'list' }, [], run),
  ).toMatchObject({ details: { reused: true } });
  await reads.run(
    'get_session_board',
    { mode: 'list' },
    [
      {
        skill: 'iching-paipan',
        source: 'official_paipan',
        sourceMessageId: 'new',
        promptText: '',
      },
    ],
    run,
  );
  await reads.run('read', { path: 'K1/SKILL.md' }, [], run);
  await reads.run('read', { path: 'K1/SKILL.md', offset: 1 }, [], run);
  await reads.run('read', { path: 'K1/SKILL.md', offset: 16001 }, [], run);
  await reads.run('grep', { query: '财运' }, [], run);
  await reads.run('grep', { query: '财运', page: 1 }, [], run);
  await reads.run('grep', { query: '财运', page: 2 }, [], run);
  expect(run).toHaveBeenCalledTimes(6);
  expect(reads.duplicates).toBe(3);
  const duplicate = { isError: false, details: { reused: true } };
  const missing = { isError: false, details: { isError: true } };
  const fresh = { isError: false, details: {} };
  for (let round = 0; round < 10; round++) {
    expect(reads.shouldClose([duplicate])).toBe(false);
    expect(reads.shouldClose([fresh, missing, duplicate, duplicate])).toBe(
      false,
    );
  }
  expect(reads.shouldClose([duplicate])).toBe(false);
  expect(reads.shouldClose([duplicate])).toBe(true);
});
it('does not resubmit a known structured answer with changed punctuation', () => {
  const t = turn('日期');
  t.questionReply = [
    { title: '提供日期？', answer: '2026-03-01', field: 'date' },
  ];
  expect(
    questionBlockReason(t, undefined, [
      { title: '日期是什么？', options: [], field: 'date' },
    ]),
  ).toContain('已经回答');
  expect(
    questionBlockReason(t, undefined, [{ title: '提供日期 ?', options: [] }]),
  ).toContain('已经回答');
});

it('does not stream a split conflicting palace claim or retain it as an assistant message', () => {
  const { host } = signals();
  const t = turn('值使');
  t.sessionBoardContexts = [
    {
      source: 'official_paipan',
      skill: 'qimen-paipan',
      sourceMessageId: 'q',
      promptText: '开门在坎',
      isCurrent: true,
      artifactData: { 值符值使: { 值使门宫: ['开', '坎'] } },
    },
  ];
  const events = turnEvents(t, host, {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  });
  for (const delta of ['值使在**', '兑七宫**。'])
    events.emit({
      type: 'message_update',
      assistantMessageEvent: { type: 'text_delta', delta },
    } as AgentEvent);
  events.emit({
    type: 'turn_end',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: '值使在**兑七宫**。' }],
    },
  } as AgentEvent);
  expect(events.check('值使在**兑七宫**。')?.field).toBe('值使');
  events.close();
  expect(JSON.stringify(host.publish.mock.calls)).not.toContain('兑七宫');
});

it('withholds assertions about a requested new chart without a receipt', () => {
  const { host } = signals();
  const t = turn('起一张盘');
  t.chartMode = 'new';
  const events = turnEvents(t, host, {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  });
  events.emit({
    type: 'turn_end',
    message: {
      role: 'assistant',
      content: [{ type: 'text', text: '虚构的新盘' }],
    },
  } as AgentEvent);
  expect(events.missingChart()).toBe(true);
  events.close();
  expect(JSON.stringify(host.publish.mock.calls)).not.toContain('虚构的新盘');
});

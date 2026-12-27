import { isDeepStrictEqual } from 'node:util';
import { readHexagram } from '@fateclaw/contracts/chat';
import type {
  SessionBoardContext,
  TurnHost,
  TurnRequest,
} from '@fateclaw/contracts/agent';
import type {
  PaipanCaller,
  PaipanResult,
} from '@fateclaw/contracts/agent/paipan';

/** Request-scoped. Never infer "created" from array position or a timestamp:
 * an old board can also be current, and two casts can have the same six lines. */
export interface TurnBoard {
  readonly readOnly: boolean;
  created?: SessionBoardContext;
  drawn?: SessionBoardContext[];
  failed?: boolean;
  repeatedRejection?: boolean;
  paipan: PaipanCaller;
}

export function prepareTurnBoard(turn: TurnRequest, host: TurnHost): TurnBoard {
  const charts = turn.capabilities?.charts ?? [];
  const readOnly =
    turn.chartMode === 'read' ||
    turn.inputKind === 'user_pasted_board' ||
    !!turn.sessionBoardContexts?.some((b) => b.selectedByUser);
  // The catalogue stays available throughout the turn. Only actual creation
  // consumes an action after the host checks the session and enabled methods.
  // Parameters rejected by the host cannot become valid merely because
  // another call ID was issued. Keep this small cache within one turn.
  const refused: Array<{
    skill: string;
    input: Record<string, unknown>;
    result: Extract<PaipanResult, { ok: false }>;
  }> = [];
  const drawn: SessionBoardContext[] = [];
  const state: TurnBoard = {
    drawn,
    readOnly,
    async paipan(operation, signal) {
      if (operation.mode === 'catalog') {
        if (
          !charts.length ||
          (operation.skill && !charts.includes(operation.skill))
        )
          return { ok: true, mode: 'catalog', catalog: [] };
        const result = await host.paipan(operation, signal);
        if (!result.ok) return result;
        if (result.mode !== 'catalog') throw new Error('排盘目录响应异常');
        return {
          ...result,
          catalog: result.catalog.filter(
            (entry) =>
              charts.includes(entry.skill) &&
              (!operation.skill || operation.skill === entry.skill),
          ),
        };
      }
      if (!readOnly && !state.created) state.failed = true;
      if (!charts.includes(operation.skill))
        return {
          ok: false,
          code: 'PAIPAN.SKILL_NOT_ENABLED',
          error: '该排盘方式未启用。',
        };
      if (turn.formChart) {
        if (turn.formChart.skill !== operation.skill)
          return {
            ok: false,
            code: 'PAIPAN.CALL_CONFLICT',
            error: '请使用用户填写的排盘表单。',
          };
        operation = { ...operation, input: turn.formChart.input };
      }
      const pair = turn.newChartPair;
      const slots = pair?.filter((x) => x === operation.skill).length ?? 1;
      if (
        readOnly ||
        drawn.length >= (pair ? 2 : 1) ||
        drawn.filter((x) => x.skill === operation.skill).length >= slots
      )
        return {
          ok: false,
          code: 'PAIPAN.CALL_CONFLICT',
          error: '已有本轮确定的盘面，请用 get_session_board 读取并直接解读。',
        };
      const { skill, input } = operation;
      const previous = refused.find(
        (item) => item.skill === skill && isDeepStrictEqual(item.input, input),
      );
      if (previous) {
        state.repeatedRejection = true;
        return previous.result;
      }
      const saved = await host.paipan(operation, signal);
      if (!saved.ok) {
        if (saved.code === 'PAIPAN.PARAM_INVALID')
          refused.push({ skill, input, result: saved });
        return saved;
      }
      if (
        saved.mode !== 'create' ||
        saved.sessionId !== turn.sessionId ||
        saved.board.source !== 'official_paipan' ||
        saved.board.skill !== operation.skill
      )
        throw new Error('排盘结果与请求不一致');
      const board = { ...saved.board, isCurrent: true };
      if (
        operation.skill === 'iching-paipan' ||
        operation.skill === 'jingzhan-paipan'
      ) {
        const cast = readHexagram(board);
        const method = (board.artifactData as { method?: string } | undefined)
          ?.method;
        if (
          !cast ||
          method !== operation.input.method ||
          (method === 'manual' && cast.code !== operation.input.yao)
        )
          throw new Error('起卦结果与本轮请求不一致');
      }
      if (!drawn.some((x) => x.sourceMessageId === board.sourceMessageId))
        drawn.push(board);
      state.created = board;
      state.failed = false;
      return { ...saved, board };
    },
  };
  return state;
}

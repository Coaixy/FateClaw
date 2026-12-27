import { manualYaoCode } from '@fateclaw/contracts/agent/paipan';
import { defineTool } from './define-tool.js';
import { type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type {
  PaipanCaller,
  PaipanOperation,
  PaipanResult,
} from '@fateclaw/contracts/agent/paipan';

import type { SessionBoardContext } from '#agent/types';
import { getJingzhanPrompt } from '#agent/pi-runtime/prompts/jingzhan';
import {
  makeToolResponder,
  type PiToolRuntimeOptions,
} from './tool-execution.js';
import { buildSessionBoardDetail } from './session-board-tool.js';
import { toJsonOutput } from './param-utils.js';

// The schema is stable for a capability snapshot. No natural-language
// routing or discovery call is required to invoke an enabled chart.
function parameters(charts?: string[]) {
  return Type.Object(
    {
      mode: Type.Union([Type.Literal('catalog'), Type.Literal('create')], {
        description:
          'catalog 查询可用盘种及参数；create 按参数起盘并保存到当前会话。',
      }),
      skill: Type.Optional(
        Type.String({
          description: '排盘方法，create 必填。catalog 可指定一种盘来查字段。',
          ...(charts?.length ? { enum: charts } : {}),
        }),
      ),
      input: Type.Optional(
        Type.Object(
          {
            method: Type.Optional(
              Type.String({
                description:
                  '按盘种选择起卦方法。手动录入用 manual，报三个数用 three，随机代摇用 dayan。',
              }),
            ),
            yao: Type.Optional(
              Type.Union(
                [
                  Type.String({ minLength: 6, maxLength: 6 }),
                  Type.Array(Type.Integer({ minimum: 6, maximum: 9 }), {
                    minItems: 6,
                    maxItems: 6,
                  }),
                  Type.Integer({ minimum: 666666, maximum: 999999 }),
                ],
                {
                  description:
                    '仅六爻、经占 method=manual 时填写。从初爻到上爻的六位爻码，每位 6、7、8、9，首选字符串，如 "789678"。',
                },
              ),
            ),
            numbers: Type.Optional(
              Type.Array(Type.Integer({ minimum: 1 }), {
                description:
                  '报数 three 用三个正整数，数字数组 array 用至少两个正整数。手动爻码用 yao。',
              }),
            ),
            datetime: Type.Optional(
              Type.String({
                description:
                  '六爻、经占、梅花的指定公历时间 YYYY-MM-DD HH:mm，当前时间省略。',
              }),
            ),
            solarDate: Type.Optional(
              Type.String({
                description:
                  '八字、紫微、奇门和大六壬的指定公历日期 YYYY-MM-DD。',
              }),
            ),
            hour: Type.Optional(Type.Integer({ minimum: 0, maximum: 23 })),
            minute: Type.Optional(Type.Integer({ minimum: 0, maximum: 59 })),
            gender: Type.Optional(
              Type.String({ description: '八字、紫微所用的男或女。' }),
            ),
            panType: Type.Optional(
              Type.String({ description: '奇门盘式，转盘或鸣法。' }),
            ),
          },
          {
            additionalProperties: true,
            description:
              '按盘种填写字段，其他可用字段见 catalog。未指定时间的奇门盘传 {}，后端使用本轮受理时间。具体月日缺少年份时暂停创建，使用 ask_user 的 year 输入框，禁止假设为今年。',
          },
        ),
      ),
    },
    { additionalProperties: false },
  );
}

export function createPiPaipanTool(
  options: PiToolRuntimeOptions & {
    paipan: PaipanCaller;
    charts?: string[];
    sessionBoards: SessionBoardContext[];
  },
): ToolDefinition {
  return defineTool({
    name: 'create_paipan',
    label: 'create_paipan',
    description:
      '生成真实盘面并保存到本次对话。已知参数直接用 mode=create。mode=catalog 只查询可用参数。仅在用户要求新盘时创建，跟进解读用 get_session_board。',
    promptSnippet:
      'Use create_paipan to create a chart when requested. Discover parameters only if needed.',
    promptGuidelines: [
      '用户明确起盘就调用 create_paipan，mode=create，填对应 skill 和 input。普通请求无需先查目录、时间、旧盘或再次确认。只有不确定字段名或用法才查该盘种的 catalog。',
      '奇门 qimen-paipan 的默认盘式是转盘，鸣法飞盘用 panType="鸣法"。未指定时间或选择现在时省略时间字段，input={} 即可。已指定年月日则传 solarDate="YYYY-MM-DD"、hour、minute。',
      '用户给出具体月日和时分但未说明年份时，绝不能采用当前年份、猜测最近日期或先排再问。先调用 ask_user，参数 {"questions":[{"title":"要排哪一年的盘？","field":"year"}]}，收到年份后结合原日期时间和盘式直接起盘。',
      '六爻 iching-paipan、经占 jingzhan-paipan 传 method。明确要求随机代摇用 dayan，指定略筮用 lueshifa。手摇用 manual 和从初到上的六位爻码 yao。',
      '六爻报数默认用 three，numbers 必须恰好三个正整数。已给一或两个数时保留已有数字，用 ask_user 只补问缺的，不可改选其他算法、猜补数字或直接起卦。仅用户明确指定数字数组起卦才用 array。',
      '起卦方式未选且没要求随机时调用 ask_user。分支示例 {"questions":[{"title":"怎么起卦？","options":["报三个数","大衍法","略筮法"]},{"title":"请报三个数？","field":"numbers","when":{"question":1,"options":[1]}}]}。',
      '梅花 meihua-paipan、大六壬 liuren-paipan 支持默认按当前时间起盘。八字 bazi-paipan、紫微 ziwei-paipan 用公历 solarDate、hour、minute 和 gender。只用用户已提供或授权的出生资料，缺少必要信息时用 ask_user。',
      '六爻和经占直接引用 board.facts 的卦名、爻位和对应数值，禁止根据数字串或表格行序重新推算。六爻的本卦世应与动爻分开读取。用户只问取辞时只报应取的卦、爻和对应原文。需要正文以外的引擎字段才调用 get_session_board 的 detail。',
      '成功后用返回的盘面事实答复，不再起盘或追问方式。没有拿到成功回执不能声称已起盘。字段错误请根据反馈修正，重复确认不能修正参数。',
    ],
    parameters: parameters(options.charts),
    executionMode: 'sequential',
    async execute(toolCallId, params, signal) {
      const respond = makeToolResponder({
        options,
        toolCallId,
        toolName: 'create_paipan',
        params,
        traceType: 'pi_paipan_completed',
        startedAt: Date.now(),
      });
      const finish = (fields: Record<string, unknown> & { isError: boolean }) =>
        respond({ ...fields, output: toJsonOutput(fields) });
      let operation: PaipanOperation;
      const skill = params.skill?.trim();
      const input =
        params.input === undefined &&
        (skill === 'qimen-paipan' ||
          skill === 'liuren-paipan' ||
          skill === 'meihua-paipan')
          ? {}
          : params.input;
      if (params.mode === 'catalog') {
        operation = { mode: 'catalog', ...(skill ? { skill } : {}) };
      } else if (
        params.mode === 'create' &&
        skill &&
        input &&
        typeof input === 'object' &&
        !Array.isArray(input)
      ) {
        const manual =
          (skill === 'iching-paipan' || skill === 'jingzhan-paipan') &&
          input.method === 'manual';
        const code = manual ? manualYaoCode(input.yao) : undefined;
        operation = {
          mode: 'create',
          skill,
          input: code ? { ...input, yao: code } : input,
          toolCallId,
        };
      } else {
        return finish({
          isError: true,
          error:
            '起盘需要 mode=create、skill 和有效的 input；请先查询 catalog 并补齐参数',
        });
      }
      let result: PaipanResult;
      try {
        result = await options.paipan(operation, signal);
      } catch {
        return finish({
          isError: true,
          error:
            '起盘服务暂时不可用；请检查会话中是否已生成盘面，不要自动重复起卦',
        });
      }
      if (!result.ok)
        return finish({
          isError: true,
          error: result.error,
          code: result.code,
          next:
            result.code === 'PAIPAN.PARAM_INVALID'
              ? '修正字段后再调用。仅缺少用户信息时用 ask_user 补问该字段，无需确认是否新建。'
              : '不要重试同一调用。',
        });
      if (result.mode === 'catalog')
        return finish({
          isError: false,
          mode: 'catalog',
          catalog: result.catalog,
        });

      for (const board of options.sessionBoards) board.isCurrent = false;
      const index = options.sessionBoards.findIndex(
        (board) => board.sourceMessageId === result.board.sourceMessageId,
      );
      const current = { ...result.board, isCurrent: true };
      if (index >= 0) options.sessionBoards[index] = current;
      else options.sessionBoards.push(current);
      return finish({
        isError: false,
        mode: 'create',
        saved: true,
        board: buildSessionBoardDetail(
          current,
          index >= 0 ? index : options.sessionBoards.length - 1,
          'created',
        ),
        interpretationGuidance: getJingzhanPrompt(current.skill),
      });
    },
  });
}

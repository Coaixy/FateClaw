import { CHART_TITLES } from '@fateclaw/contracts/agent';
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

const chartNotes: Record<keyof typeof CHART_TITLES, string> = {
  'bazi-paipan':
    '以出生公历日期 solarDate（YYYY-MM-DD）、hour、minute 和性别 gender（男或女）排四柱、大运与流年。minute 默认 0，子时划分和起运算法可选。',
  'ziwei-paipan':
    '用出生公历日期 solarDate（YYYY-MM-DD）、hour、minute 和性别 gender（男或女）排十二宫与星曜。minute 默认 0，闰月处理等选项见 catalog。',
  'iching-paipan':
    '六爻纳甲盘有本卦、变卦、爻位、六亲和世应等信息。世爻标记所处的位置，动爻标记发生变化的爻，两种属性可以落在同一爻上。',
  'jingzhan-paipan':
    '周易经占提供卦象、取辞依据和卦爻辞，适合从经文和爻变的关系理解这一卦。',
  'qimen-paipan':
    '九宫中可以对照门、星、神和天干。默认转盘，鸣法飞盘用 panType="鸣法"。当前转盘可传 input={}，指定时刻用 solarDate（YYYY-MM-DD）、hour、minute。',
  'meihua-paipan':
    '可查看本卦、互卦、变卦与体用关系。method=time 可配 datetime。counts 以 upper、lower 取数，moving 默认取两数之和。trigrams 接受 upperTrigram、lowerTrigram 和动爻位置 movingLine（1 至 6）。',
  'liuren-paipan':
    '公历时间法用 method=time，可按现在或指定的 solarDate、hour、minute 起课。古籍式用 method=yuejiang，填月将 yueJiang、占时 shiChen、日干支 riGanZhi，可选月令 yueLing。这两套参数各自独立。',
};

function chartGuide(charts = Object.keys(chartNotes)) {
  const notes = charts.flatMap((id) => {
    const key = id as keyof typeof chartNotes;
    return Object.hasOwn(chartNotes, key)
      ? [CHART_TITLES[key] + ' ' + id + ' · ' + chartNotes[key]]
      : [];
  });
  const casts = charts.filter(
    (id) => id === 'iching-paipan' || id === 'jingzhan-paipan',
  );
  if (casts.length)
    notes.push(
      casts.map((id) => CHART_TITLES[id]).join('与') +
        '的起卦方式由 method 指定。dayan 是大衍随机代摇，lueshifa 是略筮，time 是时间起卦。指定时间用 datetime（YYYY-MM-DD HH:mm）。',
      '手摇用 method=manual，yao 从初爻到上爻依次记录六个爻值（6 老阴、7 少阳、8 少阴、9 老阳）。三数起卦用 method=three，numbers 放三个正整数。已知两个数时只缺第三个。array 是另一种数字数组法，接受至少两个正整数。',
    );
  return notes;
}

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
              '按盘种填写字段，完整参数见 catalog。用户已提交完整表单时可传 {}，服务端直接使用表单原值。',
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
      '查询排盘参数，或按用户的起盘请求调用本站计算引擎。新增盘面会写入当前会话，已有盘面可由 get_session_board 查阅。',
    promptSnippet:
      'Use create_paipan to create a chart when requested. Discover parameters only if needed.',
    promptGuidelines: [
      'mode=catalog 返回本站启用的盘种及参数说明，指定 skill 可单独查看一种，无创建动作。mode=create 接受 skill 和 input，在会话里新增并保存一张盘。用户在问起法、引用例句或已取消时，没有新建授权。',
      '创建成功会返回 saved 和 board，盘面卡由客户端展示。board.facts、promptText 和原始字段可作为解读依据。一次创建对应一次结果，原盘可以重复查阅。双盘请求有两个独立的输入位置。',
      '支持按现在起盘的方法省略时间字段时，由服务端使用本轮受理时刻。指定日期时需要完整公历年月日和对应时刻。出生时间、所问事件的日期和起盘时刻可以不同。',
      ...chartGuide(options.charts),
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

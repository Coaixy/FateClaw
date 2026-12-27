import type { AgentTool } from '@earendil-works/pi-agent-core';
import {
  formatChatQuestions,
  nativeChatQuestions,
  type ChatQuestion,
} from '@fateclaw/contracts/chat';
import { Type } from 'typebox';

const form = Type.Object(
  {
    questions: Type.Array(
      Type.Object(
        {
          title: Type.String({
            minLength: 2,
            maxLength: 110,
            pattern: '^[^\\n\\r]+$',
          }),
          options: Type.Optional(
            Type.Array(
              Type.String({
                minLength: 1,
                maxLength: 48,
                pattern: '^[^\\n\\r|｜]+$',
              }),
              { maxItems: 5 },
            ),
          ),
          multiple: Type.Optional(Type.Boolean()),
          field: Type.Optional(
            Type.Union(
              [
                Type.Literal('numbers'),
                Type.Literal('year'),
                Type.Literal('text'),
              ],
              {
                description:
                  '可选输入框类型。需一次填写三个正整数用 numbers，缺四位年份用 year。使用时省略 options 和 multiple。其他文本题省略 field 或用 text。',
              },
            ),
          ),
          when: Type.Optional(
            Type.Object(
              {
                question: Type.Integer({
                  minimum: 1,
                  maximum: 2,
                  description:
                    '前置单选或多选题编号，从 1 开始，只能引用前面的问题。',
                }),
                options: Type.Array(Type.Integer({ minimum: 1, maximum: 5 }), {
                  minItems: 1,
                  maxItems: 5,
                  description:
                    '前置题选中这些选项之一时才显示本题，选项从 1 开始。',
                }),
              },
              {
                additionalProperties: false,
                description: '本题只对某个答案成立时必填。',
              },
            ),
          ),
        },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: 3 },
    ),
  },
  { additionalProperties: false },
);
export function createQuestionTool(
  save: (text: string, items: ChatQuestion[]) => void,
): AgentTool<typeof form> {
  return {
    name: 'ask_user',
    label: '确认信息',
    description:
      '用户明确要求新盘且参数已齐时直接排盘，不能要求二次确认。只在缺少必要信息时，发出问题卡并结束本轮。题干使用直接问句，例如「你的出生时间是几点？」。每题提供 2 至 5 个选项，或省略选项使用文本输入。分支追问必须设置 when。例如第 1 题有「按生辰起盘、贴已有盘、起卦」三个选项，出生资料和性别题都用 when={"question":1,"options":[1]}。不确定分支时只问第一个问题。不能要求用户选择模型或工具。',
    parameters: form,
    async execute(_, input) {
      const items = nativeChatQuestions(input.questions);
      if (!items)
        throw new Error(
          '请改用简短题干。每题提供不同的 2 至 5 个选项，文本题请省略选项。when 只能引用前面的选择题与有效的选项编号。',
        );
      const text = formatChatQuestions(items);
      save(text, items);
      return {
        content: [{ type: 'text', text: '问题已提交，请等用户回答。' }],
        details: {},
      };
    },
  };
}

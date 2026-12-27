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
                Type.Literal('date'),
                Type.Literal('time'),
                Type.Literal('datetime'),
                Type.Literal('gender'),
                Type.Literal('number'),
                Type.Literal('yao'),
                Type.Literal('bazi-paipan'),
                Type.Literal('ziwei-paipan'),
                Type.Literal('iching-paipan'),
                Type.Literal('jingzhan-paipan'),
                Type.Literal('qimen-paipan'),
                Type.Literal('liuren-paipan'),
                Type.Literal('meihua-paipan'),
                Type.Literal('text'),
              ],
              {
                description:
                  '缺一个字段时用 date、time、datetime、gender、year、number（正整数）、numbers（三个正整数）或 yao（六位爻码）。用户已选术数且需要完整表单时，field 填该术数的 -paipan 标识，每组最多一份完整表单。使用时省略 options 和 multiple。其他文本题省略 field 或用 text。',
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
      '在对话中显示一张交互式问题卡，适合了解会影响判断的实际情况、补齐起盘信息或填写表单。用户只说一个主题时，查找相应资料所需的专业选择由你自己判断。普通交流可以直接用自然语言。卡片提交后本轮结束，答案随下一条消息返回。每张卡有 1 至 3 题，每题可含 2 至 5 个不同的选项，或省略 options 接收自由输入。when 能让后续题只在选中某一分支时出现。完整表单每张卡最多一份。已有资料和上一步答案可以沿用。',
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

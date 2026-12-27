import {
  isQuestionField,
  chartField,
  type QuestionField,
} from './form-fields.js';
import { validCondition, type QuestionCondition } from './branches.js';
/** The original Markdown remains readable on older clients and in shared conversations. */
export interface ChatQuestion {
  title: string;
  /** Empty for a direct question that requires a written answer. */
  options: { label: string; detail?: string }[];
  multiple?: boolean;
  /** Explicit control requested by ask_user, independent of the title. */
  field?: QuestionField;
  when?: QuestionCondition;
}

/** Single wire format for native question cards and old text-only readers. */
export function formatChatQuestions(questions: ChatQuestion[]): string {
  return questions
    .map((q) =>
      [
        q.title.replace(
          /[?？]?$/,
          q.multiple && !q.title.includes('多选') ? '（可多选）？' : '？',
        ),
        ...q.options.map(
          (o) => '- ' + o.label + (o.detail ? '｜' + o.detail : ''),
        ),
      ].join('\n'),
    )
    .join('\n\n');
}

// Native cards have a schema. Do not reinterpret their text as a legacy list:
// a legitimate free-text field can begin with "出生地点" or "目前从事的行业".
export function nativeChatQuestions(
  value: unknown,
): ChatQuestion[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > 3) return;
  function label(value: unknown, max: number) {
    if (typeof value !== 'string') return;
    const line = value.trim();
    if (!line || line.length > max || /[\r\n`<>｜|]|https?:|\]\(/i.test(line))
      return;
    return line;
  }
  const result: ChatQuestion[] = [];
  for (const item of value) {
    if (
      !item ||
      typeof item !== 'object' ||
      (item.multiple !== undefined && typeof item.multiple !== 'boolean')
    )
      return;
    const raw = label(item.title, 120);
    if (!raw) return;
    const heading = raw
      .replace(/[?？。!！:：]+$/u, '')
      .replace(/[（(](?:可?多[选選]|单选|單選)[)）]$/u, '')
      .replace(/[?？]+$/u, '')
      .trim();
    if (
      !heading ||
      heading.length < 2 ||
      heading.length > 110 ||
      /模型选择|模型版本|选择.{0,8}模型|API\s*Key|系统提示词|充值金额|登录密码|短信验证码/i.test(
        heading,
      )
    )
      return;
    const options = item.options ?? [];
    const field = item.field === 'text' ? undefined : item.field;
    if (
      field !== undefined &&
      (!isQuestionField(field) ||
        item.multiple ||
        options.length ||
        (chartField(field) && result.some((q) => chartField(q.field))))
    )
      return;
    if (
      !Array.isArray(options) ||
      options.length === 1 ||
      options.length > 5 ||
      (item.multiple && options.length < 2)
    )
      return;
    const safe: ChatQuestion['options'] = [];
    for (const option of options) {
      const text = label(
        typeof option === 'string' ? option : option?.label,
        48,
      );
      if (!text || safe.some((x) => x.label === text)) return;
      const detail = label(option?.detail, 96);
      if (option?.detail !== undefined && !detail) return;
      safe.push({ label: text, ...(detail ? { detail } : {}) });
    }
    const title = heading + (item.multiple ? '（可多选）？' : '？');
    if (result.some((x) => x.title === title)) return;
    if (item.when !== undefined && !validCondition(item.when, result)) return;
    result.push({
      ...(item.when
        ? {
            when: {
              question: item.when.question,
              options: [...item.when.options],
            },
          }
        : {}),
      title,
      ...(field ? { field } : {}),
      options: safe,
      ...(item.multiple ? { multiple: true } : {}),
    });
  }
  return result;
}

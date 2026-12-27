import {
  chartField,
  questionChartInput,
  formatChartAnswer,
} from './form-fields.js';
import { validChartDate, chartInputIssue } from './chart-validation.js';
import type { ChatQuestion } from './questions.js';

/** The model, the saved form, and HTTP answers all use 1-based numbers. */
export interface QuestionCondition {
  question: number;
  options: number[];
}

export interface QuestionResponse {
  question: number;
  options: number[];
  text: string;
}

export function validCondition(
  value: unknown,
  previous: ChatQuestion[],
): value is QuestionCondition {
  if (!value || typeof value !== 'object') return false;
  const { question, options } = value as QuestionCondition;
  if (!Number.isInteger(question)) return false;
  const parent = previous[question - 1];
  return (
    !!parent &&
    Array.isArray(options) &&
    options.length > 0 &&
    options.length <= parent.options.length &&
    new Set(options).size === options.length &&
    options.every(
      (n) => Number.isInteger(n) && n >= 1 && n <= parent.options.length,
    )
  );
}

export function isQuestionResponseList(
  value: unknown,
): value is QuestionResponse[] {
  if (!Array.isArray(value) || !value.length || value.length > 3) return false;
  return value.every(
    (answer, i) =>
      answer &&
      typeof answer === 'object' &&
      Number.isInteger(answer.question) &&
      answer.question >= 1 &&
      answer.question <= 3 &&
      (!i || value[i - 1].question < answer.question) &&
      typeof answer.text === 'string' &&
      answer.text.length <= 500 &&
      !answer.text.includes('\n') &&
      !answer.text.includes('\r') &&
      Array.isArray(answer.options) &&
      answer.options.length <= 5 &&
      new Set(answer.options).size === answer.options.length &&
      answer.options.every(
        (n: unknown) =>
          typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 5,
      ),
  );
}

export function questionPath(
  questions: ChatQuestion[],
  responses: QuestionResponse[],
) {
  const visible: number[] = [];
  for (const [i, q] of questions.entries()) {
    if (q.when) {
      const { question, options } = q.when;
      const answer = responses.find((x) => x.question === question);
      if (!visible.includes(question - 1) || !answer) continue;
      // A typed answer may match the exact displayed label, but a free-form
      // alternative never opts someone into a hidden branch by inference.
      const matches =
        answer.options.some((n) => options.includes(n)) ||
        options.some(
          (n) =>
            questions[question - 1].options[n - 1]?.label ===
            answer.text.trim(),
        );
      if (!matches) continue;
    }
    visible.push(i);
  }
  return visible;
}

// Typed controls share the same numeric limits in the UI and on the
// server. Free-text answers do not use this validator.
export function validQuestionNumber(value: string) {
  return (
    value.length > 0 &&
    value.length <= 9 &&
    Array.from(value).every((c) => c >= '0' && c <= '9') &&
    Number(value) > 0
  );
}
export function validQuestionField(
  field: ChatQuestion['field'],
  value: string,
): boolean {
  if (chartField(field)) return !!questionChartInput(field, value);
  if (field === 'date')
    return (
      validChartDate(value) && value >= '1900-01-01' && value <= '2100-12-31'
    );
  if (field === 'time') return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (field === 'datetime')
    return (
      validQuestionField('date', value.slice(0, 10)) &&
      !chartInputIssue('', { datetime: value })
    );
  if (field === 'gender') return value === '男' || value === '女';
  if (field === 'number') return validQuestionNumber(value);
  if (field === 'yao') return /^[6789]{6}$/.test(value);
  if (field === 'numbers') {
    const parts = value.split(' ');
    return parts.length === 3 && parts.every(validQuestionNumber);
  }
  if (field === 'year') return value.length === 4 && validQuestionNumber(value);
  return true;
}

/** Validate the selected branch against server-owned labels, never accepting
 * a hidden answer as part of a later prompt. */
export function resolveQuestionAnswers(
  questions: ChatQuestion[],
  responses: QuestionResponse[],
) {
  if (!isQuestionResponseList(responses)) return;
  const path = questionPath(questions, responses);
  if (path.length !== responses.length) return;
  const parts: string[] = [],
    values: string[] = [];
  for (const [j, index] of path.entries()) {
    const q = questions[index],
      a = responses[j];
    if (
      a.question !== index + 1 ||
      (!q.multiple &&
        (a.options.length > 1 || (a.options.length && a.text.trim())))
    )
      return;
    if (a.options.some((n) => n > q.options.length)) return;
    const text = [
      ...a.options.map((n) => q.options[n - 1].label),
      a.text.trim(),
    ]
      .filter(Boolean)
      .join('、');
    if (!text || !validQuestionField(q.field, text)) return;
    values.push(text);
    const shown = chartField(q.field) ? formatChartAnswer(q.field, text) : text;
    parts.push(path.length === 1 ? shown : q.title + ' ' + shown);
  }
  return { path, content: parts.join('\n'), values };
}

/** Older clients concatenated every heading and answer with newlines.
 * Narrow only an exact stored choice that completes the path by itself. */
export function legacyBranchAnswer(questions: ChatQuestion[], text: string) {
  if (!questions.some((q) => q.when)) return;
  const first = questions[0];
  const [line, ...tail] = text.replaceAll('\r\n', '\n').split('\n');
  const choice = first.options.findIndex(
    (o) =>
      line === first.title + ' ' + o.label ||
      (!tail.length && line === o.label),
  );
  if (
    choice < 0 ||
    (tail.length &&
      (tail.length !== questions.length - 1 ||
        !tail.every((value, i) =>
          value.startsWith(questions[i + 1].title + ' '),
        )))
  )
    return;
  return resolveQuestionAnswers(questions, [
    { question: 1, options: [choice + 1], text: '' },
  ]);
}

import { parseChartIntent, type ChartIntent } from '@fateclaw/contracts/chat';

type Missing = Extract<ChartIntent, { kind: 'clarify' }>;
export interface PendingChart {
  question: string;
  field: Missing['field'];
  values: number[];
  expires: number;
}
export function readPendingChart(
  raw: string,
  now = Date.now(),
): PendingChart | null {
  if (!raw) return null;
  try {
    const state = JSON.parse(raw);
    if (
      !state ||
      !['numbers', 'method', 'year'].includes(state.field) ||
      typeof state.question !== 'string' ||
      !Number.isFinite(state.expires) ||
      state.expires <= now ||
      !Array.isArray(state.values) ||
      state.values.length > 2 ||
      !state.values.every((n: number) => Number.isSafeInteger(n) && n > 0)
    )
      return null;
    return state;
  } catch {
    return null;
  }
}

export function continueChart(
  pending: PendingChart | null,
  text: string,
  now = Date.now(),
): { next?: PendingChart; message?: string } {
  const value = text.normalize('NFKC').trim();
  const intent = parseChartIntent(value);
  if (intent.kind === 'clarify')
    return {
      next: {
        question: text,
        values: intent.values,
        field: intent.field,
        expires: now + 1800000,
      },
    };
  if (!pending || pending.expires <= now || intent.kind === 'create')
    return { message: text };
  if (/^(?:取消|不用了|先不用了|算了|不排了)[。!]*$/.test(value)) return {};
  if (pending.field === 'year') {
    const y = value.match(/^(\d{4})\s*年?(?:[,\s]*北京时[间間])?$/);
    if (y) {
      const message = pending.question.replace(/(?=\d{1,2}[月-])/, y[1] + '年');
      return parseChartIntent(message).kind === 'create'
        ? { message }
        : { next: pending };
    }
  } else {
    const method = value.match(/^(?:用)?(大衍|略筮)(?:法)?(?:随机)?(?:起卦)?$/);
    if (method)
      return { message: '用' + method[1] + '法起一卦，问' + pending.question };
    if (
      /^(?:(?:报数|報數)[\s:]*)?[\d,、\s]+$/.test(value) ||
      /^(报数|報數)$/.test(value)
    ) {
      const given = value
        .replace(/^(?:报数|報數)[\s:]*/, '')
        .split(/[,、\s]+/)
        .filter(Boolean)
        .map(Number);
      const values = given.length === 3 ? given : [...pending.values, ...given];
      if (
        values.length > 3 ||
        values.some((n) => !Number.isInteger(n) || n < 1 || n > 999999999)
      )
        return { next: pending };
      if (values.length < 3)
        return { next: { ...pending, field: 'numbers', values } };
      const topic = pending.question
        .replace(/^(?:我想|想)?(?:用)?六爻(?:看看|看一下|测|占)/, '')
        .replace(/^.*?(?:报数|報數)[\d\s，,、:]*/, '')
        .replace(/^问/, '');
      return {
        message: '六爻报数 ' + values.join(' ') + (topic ? '，问' + topic : ''),
      };
    }
  }
  // Changing the subject always abandons the earlier operation.
  return { message: text };
}

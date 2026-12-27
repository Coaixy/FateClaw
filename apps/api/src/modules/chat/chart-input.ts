import { chartClock } from '@fateclaw/contracts/chat';
import { manualYaoCode } from '@fateclaw/contracts/agent/paipan';
import { DirectPaipanError } from './paipan-errors.js';
import { getPaipanRegistryEntry } from './paipan-registry.js';

function invalid(message: string): never {
  throw new DirectPaipanError('PAIPAN.PARAM_INVALID', message, 400);
}

function validateDate(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.length !== 10 ||
    value[4] !== '-' ||
    value[7] !== '-'
  )
    invalid('solarDate 需要完整的公历日期 YYYY-MM-DD。');
  const when = new Date(value + 'T00:00:00Z');
  if (
    !Number.isFinite(when.getTime()) ||
    when.toISOString().slice(0, 10) !== value
  )
    invalid('日期不存在，请核对年月日。');
}

function validateClock(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.length !== 16 ||
    ![' ', 'T'].includes(value[10]) ||
    value[13] !== ':'
  )
    invalid('datetime 需要完整的公历日期及时间 YYYY-MM-DD HH:mm。');
  validateDate(value.slice(0, 10));
  const iso = value.slice(0, 10) + 'T' + value.slice(11);
  const when = new Date(iso + ':00Z');
  if (
    !Number.isFinite(when.getTime()) ||
    when.toISOString().slice(0, 16) !== iso
  )
    invalid('datetime 时分无效，请用 24 小时制。');
}

/** Both a live tool call and an operator preview use this same input.
 * The host knows the request clock and the registry, never the wording of
 * the conversation. Omission and partial input have different meanings. */
export function chartToolInput(
  skill: string,
  args: Record<string, unknown>,
  acceptedAt: Date,
): Record<string, unknown> {
  const schema = getPaipanRegistryEntry(skill)?.parameters;
  if (!schema) invalid('请从目录选择可用的排盘方法。');
  const input = { ...args };
  for (const key of Object.keys(input))
    if (!Object.hasOwn(schema.properties, key))
      invalid(
        '不支持该字段，请按此盘种的参数表填写。允许的字段有 ' +
          Object.keys(schema.properties).join('、') +
          '。',
      );
  if (input.solarDate !== undefined) validateDate(input.solarDate);
  if (input.datetime !== undefined) validateClock(input.datetime);
  if (skill === 'iching-paipan' || skill === 'jingzhan-paipan') {
    if (!input.method)
      invalid(
        '请指定 method。随机代摇用 dayan，用户指定略筮用 lueshifa，报三个数用 three，手动六爻用 manual。',
      );
    if (input.method === 'manual') {
      const code = manualYaoCode(input.yao);
      if (!code)
        invalid(
          'manual 需要 input.yao，按初爻到上爻传六位字符串（如 "789678"）或六个整数的数组，每位只能是 6、7、8、9。不要把爻码写进 numbers。',
        );
      input.yao = code;
    }
    if (input.yao !== undefined && input.method !== 'manual')
      invalid('传入爻码时请使用 method=manual。');
    if (input.method === 'three' || input.method === 'array') {
      const three = input.method === 'three';
      if (
        !Array.isArray(input.numbers) ||
        (three ? input.numbers.length !== 3 : input.numbers.length < 2) ||
        !input.numbers.every((n) => Number.isSafeInteger(n) && n > 0)
      )
        invalid(
          three
            ? 'three 需要三个正整数 numbers。'
            : 'array 至少需要两个正整数 numbers。',
        );
    } else if (input.numbers !== undefined)
      invalid('传入 numbers 时使用 three 或 array。');
  }
  return applyChartClock(skill, input, acceptedAt);
}

/** Freeze before queuing. A second pass must not change a timestamp already supplied. */
export function applyChartClock(
  skill: string,
  input: Record<string, unknown>,
  acceptedAt: Date,
) {
  const { date: solarDate, hour, minute, dateTime } = chartClock(acceptedAt);
  if (['iching-paipan', 'jingzhan-paipan', 'meihua-paipan'].includes(skill)) {
    return input.datetime === undefined
      ? { ...input, datetime: dateTime.replace('T', ' ') }
      : input;
  }
  const clock = { solarDate, hour, minute };
  if (
    skill === 'liuren-paipan' &&
    input.method !== 'yuejiang' &&
    (input.timeMode === 'random' || input.randomNumber !== undefined)
  ) {
    return { ...input, solarDate: input.solarDate ?? solarDate };
  }
  if (
    skill === 'qimen-paipan' ||
    (skill === 'liuren-paipan' && input.method !== 'yuejiang')
  ) {
    if (
      input.solarDate === undefined &&
      input.hour === undefined &&
      input.minute === undefined &&
      input.timeMode !== 'custom'
    )
      return {
        ...input,
        ...clock,
        ...(skill === 'liuren-paipan' ? { timeMode: 'now' } : {}),
      };
    if (input.solarDate === undefined || input.hour === undefined)
      invalid(
        '指定时间需要同时填写 solarDate 和 hour，当前时间请省略日期和时分。',
      );
  }
  return input;
}

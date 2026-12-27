import { chartClock, chartInputIssue } from '@fateclaw/contracts/chat';
import { manualYaoCode } from '@fateclaw/contracts/agent/paipan';
import { DirectPaipanError } from './paipan-errors.js';
import { getPaipanRegistryEntry } from './paipan-registry.js';

function invalid(message: string): never {
  throw new DirectPaipanError('PAIPAN.PARAM_INVALID', message, 400);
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
  }
  const issue = chartInputIssue(skill, input);
  if (issue) invalid(issue);
  return applyChartClock(skill, input, acceptedAt);
}

/** Freeze before queuing. A second pass must not change a timestamp already supplied. */
export function applyChartClock(
  skill: string,
  input: Record<string, unknown>,
  acceptedAt: Date,
) {
  const { date: solarDate, hour, minute, dateTime } = chartClock(acceptedAt);
  if (
    (skill === 'iching-paipan' || skill === 'jingzhan-paipan') &&
    input.method === 'manual' &&
    Array.isArray(input.yao)
  ) {
    const code = manualYaoCode(input.yao);
    if (!code) invalid('请按初爻到上爻填写六位爻码。');
    input = { ...input, yao: code };
  }
  if (skill === 'bazi-paipan' || skill === 'ziwei-paipan') {
    if (input.gender === 'male' || input.gender === 'female')
      input = { ...input, gender: input.gender === 'male' ? '男' : '女' };
  }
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

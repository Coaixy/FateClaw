import { parseChartIntent } from '@fateclaw/contracts/chat';
import { DirectPaipanError } from './paipan-errors.js';

export function authorizedChartInput(
  skill: string,
  proposal: Record<string, unknown>,
  question: string,
  createdAt: Date,
) {
  const intent = parseChartIntent(question);
  const reject = (message: string): never => {
    throw new DirectPaipanError('PAIPAN.PARAM_INVALID', message, 400);
  };
  if (intent.kind === 'clarify')
    return reject('起盘信息不足，请先确认起卦方式、报数或年份。');
  if (intent.kind === 'create' && intent.skill !== skill)
    return reject('请按用户指定的术数起盘。');
  if (
    intent.kind === 'discuss' &&
    /不要|不用|不想|先不|取消|别起|別起|什么是|是什么|什么意思|怎么起|怎么排|如何起|如何排|举例|示例|上次那张/.test(
      question,
    )
  )
    return reject('当前问题没有明确要求新建盘面，请先回应问题。');
  const input = intent.kind === 'create' ? intent.input : proposal;
  const now = new Date(createdAt.getTime() + 8 * 3600000).toISOString();
  if (skill === 'iching-paipan') {
    if (!input.method) return reject('请先询问用户希望如何起卦。');
    if (input.method === 'dayan' || input.method === 'lueshifa') {
      if (intent.kind !== 'create')
        return reject('随机起卦前，请用户明确选择大衍或略筮法并要求起卦。');
    }
    if (
      input.method === 'three' &&
      (!Array.isArray(input.numbers) ||
        input.numbers.length !== 3 ||
        input.numbers.some((v) => !Number.isSafeInteger(v)))
    )
      return reject('报数起卦需要三个整数。');
    if (
      input.method === 'manual' &&
      (typeof input.yao !== 'string' || !/^[6789]{6}$/.test(input.yao))
    )
      return reject('请确认从初爻到上爻的六位爻值。');
    return {
      ...input,
      datetime: input.datetime ?? now.slice(0, 16).replace('T', ' '),
    };
  }
  if (
    skill === 'qimen-paipan' &&
    !input.solarDate &&
    input.hour === undefined
  ) {
    if (
      intent.kind !== 'create' &&
      !/(现在|現在|当前|當前|此刻)/.test(question)
    )
      return reject('请确认起局的年月日和时刻。');
    return {
      ...input,
      solarDate: now.slice(0, 10),
      hour: Number(now.slice(11, 13)),
      minute: Number(now.slice(14, 16)),
    };
  }
  return input;
}

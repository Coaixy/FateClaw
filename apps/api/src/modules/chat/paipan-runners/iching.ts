import {
  dayan,
  decodePan,
  lueshifa,
  manualQiGua,
  numberArrayQiGua,
  solarToLunar,
  threeNumberQiGua,
  timeQiGua,
  type PanResult,
  type YaoString,
} from 'iching-shifa';

const METHODS = [
  'dayan',
  'lueshifa',
  'manual',
  'three',
  'array',
  'time',
] as const;

type IchingMethod = (typeof METHODS)[number];

interface IchingInput {
  method?: IchingMethod;
  yao?: string;
  numbers?: number[];
  datetime?: string;
}

export type IchingPaipanResult = PanResult & {
  method: IchingMethod;
  castSource: IchingMethod | 'coins';
  coinTosses?: number[][];
  castNumbers?: number[];
};

function parseDatetime(value: string | undefined): Date {
  if (!value) throw new Error('缺少已确认的起卦时间');
  const date = new Date(value.includes('T') ? value : value.replace(' ', 'T'));
  if (Number.isNaN(date.getTime())) throw new Error(`非法 datetime: ${value}`);
  return date;
}

function hourToZhiIndex(hour: number): number {
  if (hour === 23 || hour === 0) return 1;
  return Math.floor((hour + 1) / 2) + 1;
}

function generateYao(
  method: IchingMethod,
  input: IchingInput,
  when: Date,
): YaoString {
  const { yao, numbers } = input;
  switch (method) {
    case 'dayan':
      return dayan();
    case 'lueshifa':
      return lueshifa();
    case 'manual':
      if (!yao)
        throw new Error('method=manual 需要 yao（6位爻字符串，如 "789678"）');
      return manualQiGua(yao);
    case 'three':
      if (!Array.isArray(numbers) || numbers.length !== 3) {
        throw new Error('method=three 需要 numbers 长度为 3');
      }
      return threeNumberQiGua(
        numbers[0] ?? 0,
        numbers[1] ?? 0,
        numbers[2] ?? 0,
      );
    case 'array': {
      if (!Array.isArray(numbers) || numbers.length < 2) {
        throw new Error('method=array 需要 numbers 长度 >= 2');
      }
      return numberArrayQiGua(numbers, hourToZhiIndex(when.getHours()));
    }
    case 'time': {
      const lunar = solarToLunar(
        when.getFullYear(),
        when.getMonth() + 1,
        when.getDate(),
        when.getHours(),
      );
      return timeQiGua(
        when.getFullYear(),
        when.getMonth() + 1,
        when.getDate(),
        when.getHours(),
        lunar.month,
        lunar.day,
        lunar.yearGanZhi.di,
        lunar.hourGanZhi.di,
      );
    }
  }
}

/** 六爻与经占共用一次起卦和解码，保留各自的展示及解读方式。 */
export async function runIchingPaipan(
  input: Record<string, unknown>,
): Promise<IchingPaipanResult> {
  const { method = 'dayan', datetime } = input as IchingInput;

  if (!METHODS.includes(method)) {
    throw new Error(`method 必须是 ${METHODS.join('/')} 之一`);
  }

  const when = parseDatetime(datetime);
  const yaoString = generateYao(method, input as IchingInput, when);

  const pan = decodePan(yaoString, {
    year: when.getFullYear(),
    month: when.getMonth() + 1,
    day: when.getDate(),
    hour: when.getHours(),
    minute: when.getMinutes(),
  });

  // The upstream single-line explanation can invert the label (二九
  // instead of 九二). Use the actual verse indexed by the moving position.
  const moving =
    pan.dongYaoCount === 1
      ? pan.benGua.yaoList.find((line) => line.isMoving)
      : undefined;
  const verse = moving && pan.benGua.yaoCi[moving.position - 1];
  return {
    method,
    ...pan,
    castSource: input.coinTosses ? 'coins' : method,
    ...(input.coinTosses ? { coinTosses: input.coinTosses as number[][] } : {}),
    ...(method === 'array' || method === 'three'
      ? { castNumbers: [...(input.numbers as number[])] }
      : {}),
    explanation: verse
      ? '一爻动，以本卦动爻爻辞为准。' + verse
      : pan.explanation,
  };
}

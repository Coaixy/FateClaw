import { getGaoDaoYiDuan, type GaoDaoYiDuanResult } from 'iching-shifa';
import { runIchingPaipan, type IchingPaipanResult } from './iching.js';

export type JingzhanPaipanResult = IchingPaipanResult & {
  gaoDaoYiDuan?: GaoDaoYiDuanResult;
};

export async function runJingzhanPaipan(
  input: Record<string, unknown>,
): Promise<JingzhanPaipanResult> {
  const pan = await runIchingPaipan(input);
  return {
    ...pan,
    // Only the abbreviated method includes historical examples. Always
    // retrieve them using this cast's code, without a second draw.
    gaoDaoYiDuan:
      pan.method === 'lueshifa' ? getGaoDaoYiDuan(pan.yaoString) : undefined,
  };
}

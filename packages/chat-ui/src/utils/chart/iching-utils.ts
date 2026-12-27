export type YaoValue = 6 | 7 | 8 | 9;

export interface IchingYao {
  position: number;
  yaoValue: YaoValue;
  isMoving: boolean;
  naJia?: string;
  naYin?: string;
  wuXing: string;
  liuQin: string;
  liuShou: string;
  shiYing: string;
  suiXian?: {
    startAge: number;
    endAge: number;
  };
  xingXiu?: string;
  suoBo?: string;
}

export interface IchingFuShen {
  fuLiuQin: string;
  fuNaJia: string;
  fuNaYin?: string;
  fuWuXing: string;
  hostPosition: number;
}

export interface IchingGua {
  guaName?: string;
  palace?: string;
  palaceWuXing?: string;
  palaceLevel?: string;
  yaoList: IchingYao[];
  guaCi?: string;
  yaoCi?: string[];
  tuanCi?: string;
  shenYao?: number;
  fuShen?: IchingFuShen[];
  pangFuShen?: IchingFuShen[];
}

export interface GaoDaoYiDuanLine {
  line: number;
  title: string;
  xiang: string;
  commentary: string;
}

export interface GaoDaoYiDuan {
  guaName: string;
  intro: string;
  movingLines: GaoDaoYiDuanLine[];
}

export function isYang(value: number): boolean {
  return value === 7 || value === 9;
}

export function isShi(shiYing: string | undefined): boolean {
  return shiYing === '世';
}
export function isYing(shiYing: string | undefined): boolean {
  return shiYing === '應' || shiYing === '应';
}
export function getShiYingLabel(shiYing: string | undefined): '世' | '应' | '' {
  if (isShi(shiYing)) return '世';
  if (isYing(shiYing)) return '应';
  return '';
}

export { hexagramName } from '@fateclaw/contracts/chat';

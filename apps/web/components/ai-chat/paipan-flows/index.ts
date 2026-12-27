'use client';

import type { PaipanFlowComponent, PaipanSkillId } from './types';
import { BaziFlow } from './flows/bazi-flow';
import { IchingFlow } from './flows/iching-flow';
import { JingzhanFlow } from './flows/jingzhan-flow';
import { LiurenFlow } from './flows/liuren-flow';
import { MeihuaFlow } from './flows/meihua-flow';
import { QimenFlow } from './flows/qimen-flow';
import { ZiweiFlow } from './flows/ziwei-flow';

export type {
  PaipanFlowChange,
  PaipanFlowFieldKit,
  PaipanFlowHelpers,
  PaipanFlowProps,
  PaipanSkillId,
} from './types';

const PAIPAN_FLOW_REGISTRY: Record<PaipanSkillId, PaipanFlowComponent> = {
  'bazi-paipan': BaziFlow,
  'ziwei-paipan': ZiweiFlow,
  'iching-paipan': IchingFlow,
  'jingzhan-paipan': JingzhanFlow,
  'meihua-paipan': MeihuaFlow,
  'liuren-paipan': LiurenFlow,
  'qimen-paipan': QimenFlow,
};

export function resolvePaipanFlow(skill: string): PaipanFlowComponent | null {
  return PAIPAN_FLOW_REGISTRY[skill as PaipanSkillId] ?? null;
}

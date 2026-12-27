'use client';

import { BaziFlow } from './bazi-flow';
import type { PaipanFlowProps } from '../types';

export function ZiweiFlow(props: PaipanFlowProps) {
  return <BaziFlow {...props} enableGanzhiReverse={false} />;
}

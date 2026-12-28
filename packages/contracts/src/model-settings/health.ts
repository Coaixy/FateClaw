import type { RuntimeModelPoolNode } from './index.js';
export interface ModelPoolClaim {
  generation: number;
  token: string | null;
}

export interface RoutingSample {
  id: string;
  samples: number;
  failures: number;
  throttled: number;
  pending: number;
  firstMs: number | null;
  consecutive: number;
}

export interface ModelPoolHealthStore {
  recent?(nodes: RuntimeModelPoolNode[]): Promise<Map<string, RoutingSample>>;
  claim(
    node: RuntimeModelPoolNode,
    token: string,
  ): Promise<ModelPoolClaim | null>;
  finish(
    node: RuntimeModelPoolNode,
    claim: ModelPoolClaim,
    outcome: 'success' | 'failure' | 'release',
  ): Promise<void>;
}

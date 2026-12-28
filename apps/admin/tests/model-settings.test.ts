import { describe, expect, it } from 'vitest';
import {
  allocation,
  toDraft,
  estimateCharge,
  type NodeInput,
} from '@/components/models/model-settings';
import type { AdminSystemConfigOverview } from '@/lib/admin-api';
const node: NodeInput = {
  id: 'test',
  pi_api: 'openai-responses',
  display_name: 'One',
  model_name: 'a',
  base_url: null,
  context_window_tokens: null,
  enabled: true,
  weight: 1,
};
const settings: AdminSystemConfigOverview = {
  revision: 7,
  enabled: false,
  thinking_level: 'high',
  model: {
    id: 'a',
    model_key: 'official',
    model_name: 'a',
    description: '',
    has_secret: true,
    context_window_tokens: null,
    display_name: 'One',
    input_token_price_per_million_coins: 200,
    output_token_price_per_million_coins: 400,
  },
  nodes: [
    {
      ...node,
      id: 'test',
      auth_mode: 'openai_api_key',
      has_secret: true,
      updated_at: '',
      failure_count: 1,
      cooldown_until: null,
      is_primary: true,
    },
  ],
};
describe('model controls', () => {
  it('uses enabled weights only', () => {
    expect(
      allocation([
        node,
        { ...node, weight: 3 },
        { ...node, weight: 5, enabled: false },
      ]),
    ).toEqual([25, 75, 0]);
    expect(allocation([{ ...node, enabled: false }])).toEqual([0]);
  });
  it('converts the displayed prices per million and rounds the sum to cents', () => {
    expect(estimateCharge(settings.model, 10000, 2000)).toBe(2.8);
    expect(estimateCharge(settings.model, 20, 10)).toBe(0.01);
  });
  it('transmits the revision and excludes runtime health, locked fields and key placeholders', () => {
    const draft = toDraft(settings);
    expect(draft.revision).toBe(7);
    expect(draft.enabled).toBe(false);
    expect(draft.nodes).toEqual([{ ...node, auth_mode: 'openai_api_key' }]);
  });
});

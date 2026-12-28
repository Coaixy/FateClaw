import type { ModelSettingsOverviewDto } from '@fateclaw/contracts/model-settings';

import { createAuthScopedInFlightCache } from '@/lib/auth-scoped-cache';
import { requestJson } from '@/lib/http/client';
export type ModelSettingsOverview = ModelSettingsOverviewDto;

const modelSettingsRequestCache =
  createAuthScopedInFlightCache<ModelSettingsOverview>();

export const modelSettingsApi = {
  overview: () =>
    modelSettingsRequestCache.get(() =>
      requestJson<ModelSettingsOverview>('/api/model-settings'),
    ),
};

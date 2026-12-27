import type { AgentCapabilities } from '@fateclaw/contracts/agent';
import type {
  AdminModelPoolNodeUpdateDto,
  ModelCheckNode,
  ModelPreflight,
} from '@fateclaw/contracts/model-settings';
import { getDbPool } from '#infrastructure/db-pool';
import { captureCapabilities } from '#modules/agent/capabilities';
import {
  normalizeConfiguredContextWindowTokens,
  resolveContextWindow,
} from '#shared/model-context-window';
import { getDefaultMaxOutputTokens } from '#shared/output-token-policy';

export async function preflightModels(
  nodes: AdminModelPoolNodeUpdateDto[],
  catalogue?: AgentCapabilities,
) {
  const targets = nodes
    .filter((n) => n.enabled)
    .map((n) => {
      const model = n.model_name.trim();
      const window = resolveContextWindow({
        model,
        configured: normalizeConfiguredContextWindowTokens(
          n.context_window_tokens,
          n.display_name,
        ),
      });
      return {
        name: n.display_name.trim(),
        protocol: n.pi_api,
        window,
        output: getDefaultMaxOutputTokens(model, window),
      };
    });
  const path = import.meta.url.endsWith('.ts')
    ? 'src/model-preflight.ts'
    : 'dist/model-preflight.js';
  const { checkModelWindows } = (await import(
    new URL('../../../../agent-runtime/' + path, import.meta.url).href
  )) as {
    checkModelWindows: (
      caps: AgentCapabilities,
      nodes: ModelCheckNode[],
    ) => ModelPreflight;
  };
  return checkModelWindows(
    catalogue ?? (await captureCapabilities(getDbPool())),
    targets,
  );
}

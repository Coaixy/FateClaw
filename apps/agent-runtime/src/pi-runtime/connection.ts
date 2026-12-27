import { normalizeContext } from '@earendil-works/pi-ai';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import {
  isOpenCodeGoBaseUrl,
  openCodeGoHeaders,
} from '@fateclaw/contracts/model-settings';
import { createHash, randomUUID } from 'node:crypto';
import type { Api, Model, Context } from '@earendil-works/pi-ai';

import type { LlmRuntimeSnapshot } from '#agent/types';

export function resolvePiProvider(
  runtime: Pick<LlmRuntimeSnapshot, 'piApi' | 'providerKey'>,
): string {
  return `fateclaw-${runtime.piApi}-${runtime.providerKey}`;
}

export function resolveBaseUrl(runtime: LlmRuntimeSnapshot): string {
  if (runtime.source !== 'official') throw new Error('仅支持站点配置的模型');
  if (runtime.baseUrl) return runtime.baseUrl;
  switch (runtime.piApi) {
    case 'anthropic-messages':
      return 'https://api.anthropic.com';
    case 'google-generative-ai':
      return 'https://generativelanguage.googleapis.com';
    case 'openai-completions':
    case 'openai-responses':
      return 'https://api.openai.com/v1';
  }
}

type ModelIdentity = Pick<
  LlmRuntimeSnapshot,
  'piApi' | 'providerKey' | 'model'
>;

function isDeepSeekMessages(runtime: ModelIdentity): boolean {
  return (
    runtime.piApi === 'anthropic-messages' &&
    /(?:^|\/)deepseek(?:[-/]|$)/i.test(runtime.model)
  );
}

/** Pi only replays thinking from the same provider, API and model. */
export function requiresDisabledThinking(
  runtime: ModelIdentity,
  context: Context,
): boolean {
  if (!isDeepSeekMessages(runtime)) return false;
  const usesTools =
    context.tools?.length ||
    context.messages.some(
      (message) =>
        message.role === 'toolResult' ||
        (message.role === 'system' && message.toolsAdded?.length),
    );
  if (!usesTools) return false;
  const provider = resolvePiProvider(runtime);
  return context.messages.some(
    (message) =>
      message.role === 'assistant' &&
      message.stopReason !== 'error' &&
      message.stopReason !== 'aborted' &&
      (message.api !== runtime.piApi ||
        message.model !== runtime.model ||
        message.provider !== provider ||
        !message.content.some(
          (block) =>
            block.type === 'thinking' && block.thinking.trim().length > 0,
        )),
  );
}

export function resolvePiCompat(
  runtime: LlmRuntimeSnapshot,
): Model<Api>['compat'] {
  if (isDeepSeekMessages(runtime)) return { allowEmptySignature: true };
  if (runtime.piApi !== 'openai-completions') return undefined;
  return {
    supportsStrictMode: false,
    supportsDeveloperRole: false,
  };
}

// Each attempt receives its own credential and static model. No global registry.
export type TurnProvider = {
  model: Model<Api>;
  modelRuntime: Pick<ModelRuntime, 'streamSimple'>;
};
export async function createTurnProvider(
  runtime: LlmRuntimeSnapshot,
  routingSessionId?: string,
): Promise<TurnProvider> {
  const baseUrl = resolveBaseUrl(runtime);
  const provider = resolvePiProvider(runtime);
  const headers = isOpenCodeGoBaseUrl(baseUrl)
    ? openCodeGoHeaders(
        routingSessionId
          ? createHash('sha256').update(routingSessionId).digest('base64url')
          : randomUUID(),
      )
    : undefined;
  const model: Model<Api> = {
    id: runtime.model,
    name: runtime.model,
    provider,
    api: runtime.piApi,
    baseUrl,
    headers,
    reasoning: true,
    input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: runtime.contextWindowTokens ?? 128000,
    maxTokens: runtime.maxOutputTokens ?? 16384,
    compat: resolvePiCompat(runtime),
  };
  const stream = (await (async () => {
    switch (runtime.piApi) {
      case 'openai-completions':
        return (await import('@earendil-works/pi-ai/api/openai-completions'))
          .streamSimple;
      case 'openai-responses':
        return (await import('@earendil-works/pi-ai/api/openai-responses'))
          .streamSimple;
      case 'anthropic-messages':
        return (await import('@earendil-works/pi-ai/api/anthropic-messages'))
          .streamSimple;
      case 'google-generative-ai':
        return (await import('@earendil-works/pi-ai/api/google-generative-ai'))
          .streamSimple;
    }
  })()) as import('@earendil-works/pi-ai').StreamFunction;
  return {
    model,
    modelRuntime: {
      streamSimple: (m, context, options) =>
        stream(m, normalizeContext(context), {
          ...options,
          apiKey: runtime.apiKey,
          maxRetries: 0,
        }),
    },
  };
}

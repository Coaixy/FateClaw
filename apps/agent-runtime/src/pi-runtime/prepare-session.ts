import { soulToolsAvailable } from '#agent/pi-runtime/tools/soul-tool';
import { randomUUID } from 'node:crypto';
import { createHostToolCaller } from '#agent/host-tool-client';
import { createPaipanCaller } from '#agent/paipan-client';
import { getRequestId, type RequestScope } from '#agent/request-scope';
import type { RequestRuntime } from '#agent/runtime';
import { traceEvent } from '#agent/trace';
import type { ContainerInput } from '#agent/types';
import { createPiSessionContext } from './context-layer.js';
import {
  assertCustomBaseUrlIsPublic,
  createPiProviderRuntime,
} from './provider.js';
import { createPiResourceLoader } from './resource-loader.js';

export interface PreparePiSessionOptions {
  containerInput: ContainerInput;
  runtime: RequestRuntime;
  requestScope: RequestScope;
}

export async function preparePiSession({
  containerInput,
  runtime,
  requestScope,
}: PreparePiSessionOptions) {
  // 自配（BYOK）Base URL 的解析型 SSRF 校验：同步字面量校验挡不住「公网域名解析到内网」，
  // 建 provider（发起真实 LLM 请求）之前先做一次 DNS 解析级校验。
  await assertCustomBaseUrlIsPublic(containerInput.llmRuntime);
  const preparationStartedAt = Date.now();
  const requestId = getRequestId(requestScope);
  const routingSessionId =
    containerInput.sessionId?.trim() || requestId || randomUUID();
  let paipan =
    requestId && containerInput.executionId && containerInput.sessionId
      ? createPaipanCaller({
          accountId: containerInput.accountId,
          requestId,
          executionId: containerInput.executionId,
        })
      : undefined;
  if (
    containerInput.capabilities?.charts.length === 0 ||
    containerInput.inputKind === 'user_pasted_board' ||
    containerInput.sessionBoardContexts?.some((board) => board.selectedByUser)
  )
    paipan = undefined;
  const visualization =
    requestId &&
    containerInput.executionId &&
    containerInput.sessionId &&
    containerInput.accountId.startsWith('web:')
      ? createHostToolCaller('visualization', {
          accountId: containerInput.accountId,
          requestId,
          executionId: containerInput.executionId,
        })
      : undefined;
  const contextPromise = (
    soulToolsAvailable(containerInput)
      ? runtime.deps.soulStore.canEdit(containerInput.accountId)
      : Promise.resolve(false)
  ).then(async (soulEditEnabled) => ({
    ...(await createPiSessionContext({
      containerInput,
      runtime,
      requestScope,
      soulEditEnabled,
      paipanEnabled: Boolean(paipan),
    })),
    soulEditEnabled,
  }));
  const [providerRuntime, sessionContext] = await Promise.all([
    createPiProviderRuntime(containerInput.llmRuntime, routingSessionId),
    contextPromise,
  ]);
  const resourceLoader = createPiResourceLoader({
    containerInput,
    piContextPrompt: sessionContext.prompt,
    soulEditEnabled: sessionContext.soulEditEnabled,
    paipanEnabled: Boolean(paipan),
  });
  traceEvent(
    {
      type: 'agent_timing',
      stage: 'preparation',
      durationMs: Date.now() - preparationStartedAt,
    },
    requestScope,
  );
  return {
    routingSessionId,
    paipan,
    visualization,
    providerRuntime,
    sessionContext,
    resourceLoader,
  };
}

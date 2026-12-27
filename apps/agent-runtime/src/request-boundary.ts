import { log } from './io.js';
import { mapContainerErrorToPublicError } from './public-error.js';
import { listTranscriptEvents } from './transcript-store.js';
import { createRequestRuntime } from './runtime.js';
import type { AgentRuntimeDeps } from './deps.js';
import { readPartialUsage } from './partial-usage.js';
import { executePiRuntime } from '#agent/pi-runtime/index';
import {
  createRequestScope,
  listScopedTraceEvents,
  setRequestId,
  getRequestId,
  type RequestScope,
} from './request-scope.js';
import { ContainerInput, ContainerOutput } from './types.js';

function buildSessionId(sessionId?: string): string {
  if (sessionId) {
    return sessionId;
  }

  return `fateclaw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function executeContainerInput(
  containerInput: ContainerInput,
  requestScope: RequestScope = createRequestScope(),
  depsOverride?: AgentRuntimeDeps,
  options?: {
    onSessionReady?: (sessionControls: { abort: () => Promise<void> }) => void;
  },
): Promise<ContainerOutput> {
  const sessionId = buildSessionId(containerInput.sessionId);
  const runtime = createRequestRuntime({ deps: depsOverride });
  if (!getRequestId(requestScope)) {
    setRequestId(requestScope, sessionId);
  }

  const llmRuntime = containerInput.llmRuntime;
  const provider = llmRuntime.piApi;
  const model = llmRuntime.model;

  log(
    `使用 provider=${provider}, model=${model}, historyCount=${containerInput.history.length}`,
  );

  try {
    const kernelResult = await executePiRuntime({
      containerInput,
      llmRuntime,
      runtime,
      requestScope,
      onSessionReady: options?.onSessionReady,
    });

    const transcript = listTranscriptEvents(requestScope);
    const traceEvents = listScopedTraceEvents(requestScope);
    return {
      status: 'success',
      result: kernelResult.text,
      newSessionId: sessionId,
      usage: kernelResult.usage,
      skillContext:
        kernelResult.skillContext.length > 0
          ? kernelResult.skillContext
          : undefined,
      transcript: transcript.length > 0 ? transcript : undefined,
      model,
      provider,
      traceEvents: traceEvents.length > 0 ? traceEvents : undefined,
      agentGraph: kernelResult.agentGraph,
      piSession: kernelResult.piSession,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);

    log(`Agent 出错: ${errorMessage}`);

    const transcript = listTranscriptEvents(requestScope);
    const traceEvents = listScopedTraceEvents(requestScope);
    const partialUsage = readPartialUsage(error);
    return {
      status: 'error',
      result: null,
      newSessionId: sessionId,
      error: errorMessage,
      ...mapContainerErrorToPublicError(error, { llmRuntime }),
      usage: partialUsage,
      transcript: transcript.length > 0 ? transcript : undefined,
      model,
      provider,
      traceEvents: traceEvents.length > 0 ? traceEvents : undefined,
    };
  }
}

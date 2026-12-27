import type { AgentToolResult } from '@earendil-works/pi-coding-agent';

import { traceEvent } from '#agent/trace';
import type { RequestScope } from '#agent/request-scope';
import type { PiToolExecutionRecord } from '#agent/pi-runtime/types';

export interface PiToolRuntimeOptions {
  requestScope: RequestScope;
  recordExecution(record: PiToolExecutionRecord): void;
}

export function completePiToolExecution<TDetails extends { output: string }>({
  options,
  toolCallId,
  toolName,
  params,
  output,
  details,
  isError,
  traceType,
  startedAt,
  traceFields,
}: {
  options: PiToolRuntimeOptions;
  toolCallId: string;
  toolName: string;
  params: Record<string, unknown>;
  output: string;
  details: TDetails;
  isError: boolean;
  traceType: string;
  startedAt: number;
  traceFields?: Record<string, unknown>;
}): AgentToolResult<TDetails> {
  if (options.requestScope.shared)
    return { content: [{ type: 'text', text: output }], details };
  options.recordExecution({
    invocation: {
      id: toolCallId,
      toolName,
      args: params,
    },
    output,
    isError,
  });
  options.requestScope.transcript.push({
    type: 'tool_use',
    invocation: {
      id: toolCallId,
      toolName,
      args: params,
      source: 'model',
    },
  });
  options.requestScope.transcript.push({
    type: 'tool_result',
    invocationId: toolCallId,
    ok: !isError,
    output,
  });
  traceEvent(
    {
      type: traceType,
      elapsedMs: Date.now() - startedAt,
      isError,
      ...traceFields,
    },
    options.requestScope,
  );

  traceEvent(
    {
      type: 'agent_timing',
      stage: 'tool',
      durationMs: Date.now() - startedAt,
    },
    options.requestScope,
  );

  return {
    content: [{ type: 'text', text: output }],
    details,
  };
}

export function makeToolResponder(base: {
  options: PiToolRuntimeOptions;
  toolCallId: string;
  toolName: string;
  params: Record<string, unknown>;
  traceType: string;
  startedAt: number;
}) {
  return <TDetails extends { output: string; isError: boolean }>(
    details: TDetails,
    traceFields?: Record<string, unknown>,
  ): AgentToolResult<TDetails> =>
    completePiToolExecution({
      options: base.options,
      toolCallId: base.toolCallId,
      toolName: base.toolName,
      params: base.params,
      output: details.output,
      details,
      isError: details.isError,
      traceType: base.traceType,
      startedAt: base.startedAt,
      traceFields,
    });
}

import { getContext } from './context.js';
import type { RequestScope } from './request-scope.js';
import {
  appendScopedTraceEvent,
  getRequestId,
  markRequestActivity,
} from './request-scope.js';
import type { TraceEventEntry } from './types.js';

// Activity drives the watchdog independently of logging. Only warnings and
// errors need the host logger. Never serialize routine prompts or tool args.
export function traceEvent(
  event: Record<string, unknown>,
  scope?: RequestScope,
): void {
  if (scope) markRequestActivity(scope);
  const { type, level } = event;
  if (typeof type !== 'string') return;
  const diagnostic = level === 'warn' || level === 'error';
  let fields: Record<string, unknown>;
  if (diagnostic) {
    let accountId: string | undefined;
    try {
      accountId = getContext().accountId;
    } catch {
      accountId = undefined;
    }
    fields = {
      ...event,
      accountId,
      requestId: scope ? getRequestId(scope) : undefined,
    };
  } else if (type === 'agent_timing') {
    fields = { stage: event.stage, durationMs: event.durationMs };
  } else if (type === 'model_usage') {
    fields = {
      cacheReadTokens: event.cacheReadTokens,
      cacheWriteTokens: event.cacheWriteTokens,
    };
  } else if (type === 'pi_turn_end') {
    fields = { toolResultCount: event.toolResultCount };
  } else if (type === 'pi_session_started') {
    fields = { builtinToolsDisabled: event.builtinToolsDisabled };
  } else if (type === 'pi_compaction_end') {
    // Local lifecycle signals never include the conversation summary.
    const data = event.event as
      { aborted?: boolean; result?: { tokensBefore?: number } } | undefined;
    fields = {
      event: {
        aborted: data?.aborted,
        result: data?.result && { tokensBefore: data.result.tokensBefore },
      },
    };
  } else if (event.isError === true) {
    fields = {
      isError: true,
      errorCode: event.errorCode,
      toolName: event.toolName,
    };
  } else return;
  const entry: TraceEventEntry = {
    ...fields,
    type,
    timestamp: new Date().toISOString(),
  };
  if (diagnostic)
    process.stderr.write(`[trace:${level}] ${JSON.stringify(entry)}\n`);
  if (scope) appendScopedTraceEvent(scope, entry);
}

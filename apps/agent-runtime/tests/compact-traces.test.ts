import { expect, it, vi } from 'vitest';
import {
  createRequestScope,
  listScopedTraceEvents,
} from '#agent/request-scope';
import { traceEvent } from '#agent/trace';

it('does not serialize prompt, manifest, or tool args and still advances the watchdog', () => {
  const scope = createRequestScope();
  scope.lastActivityAtMs = 0;
  const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    for (const type of [
      'request_start',
      'pi_tool_execution_start',
      'pi_context_loaded',
      'model_pool_attempt_started',
    ]) {
      traceEvent(
        {
          type,
          args: BigInt(3),
          promptPreview: 'private',
          manifest: 'private',
        },
        scope,
      );
    }
    expect(scope.lastActivityAtMs).toBeGreaterThan(0);
    expect(scope.traceEvents).toEqual([]);
    expect(write).not.toHaveBeenCalled();
  } finally {
    write.mockRestore();
  }
});

it('sends only counters and completion stamps to the API', () => {
  const scope = createRequestScope();
  traceEvent({ type: 'pi_session_started', piSessionFile: 'private' }, scope);
  traceEvent(
    {
      type: 'model_usage',
      cacheReadTokens: 42,
      cacheWriteTokens: 7,
      unused: 'private',
    },
    scope,
  );
  traceEvent(
    {
      type: 'agent_timing',
      stage: 'generation',
      durationMs: 800,
      toolName: 'private',
    },
    scope,
  );
  traceEvent({ type: 'pi_turn_end', toolResultCount: 2 }, scope);
  const events = listScopedTraceEvents(scope);
  expect(events).toEqual([
    {
      type: 'model_usage',
      cacheReadTokens: 42,
      cacheWriteTokens: 7,
      timestamp: expect.any(String),
    },
    {
      type: 'agent_timing',
      stage: 'generation',
      durationMs: 800,
      timestamp: expect.any(String),
    },
    { type: 'pi_turn_end', timestamp: expect.any(String) },
  ]);
});

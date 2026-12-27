import {
  AGENT_MAX_DURATION_MS,
  AGENT_STALL_MS,
} from '@fateclaw/contracts/agent';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('leaves time for delivery and recovery before releasing session locks', async () => {
  const chain = await import('#shared/timeout-chain');
  expect(AGENT_STALL_MS).toBeLessThan(AGENT_MAX_DURATION_MS);
  expect(AGENT_MAX_DURATION_MS).toBeLessThan(chain.INBOX_STALL_FAIL_MS);
  expect(chain.INBOX_STALL_FAIL_MS).toBeLessThan(
    chain.AI_CHAT_REQUEST_TIMEOUT_MS,
  );
  expect(chain.SESSION_PROCESSING_LOCK_TTL_SECONDS * 1000).toBeGreaterThan(
    chain.AI_CHAT_REQUEST_TIMEOUT_MS,
  );
  expect(chain.INBOX_STALL_WARN_MS).toBeLessThan(chain.INBOX_STALL_FAIL_MS);
});

it('ignores legacy env settings even when they used to prevent startup', async () => {
  vi.stubEnv('AGENT_REQUEST_TIMEOUT', '1');
  vi.stubEnv('AI_CHAT_REQUEST_TIMEOUT', '2');
  vi.stubEnv('AGENT_RUNTIME_REQUEST_TIMEOUT_MS', '3');
  vi.stubEnv('AGENT_RUNTIME_REQUEST_MAX_DURATION_MS', '9999999');
  const chain = await import('#shared/timeout-chain');
  expect(AGENT_STALL_MS).toBe(8 * 60_000);
  expect(AGENT_MAX_DURATION_MS).toBe(25 * 60_000);
  expect(chain.INBOX_STALL_FAIL_MS).toBe(27 * 60_000);
  expect(chain.AI_CHAT_REQUEST_TIMEOUT_MS).toBe(30 * 60_000);
  expect(chain.SESSION_PROCESSING_LOCK_TTL_SECONDS).toBe(35 * 60);
});

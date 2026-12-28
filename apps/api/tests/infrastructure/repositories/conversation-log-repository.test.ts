import { TOOL_MARKUP_PATTERN } from '@fateclaw/contracts/chat';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetDbPool } = vi.hoisted(() => ({
  mockGetDbPool: vi.fn(),
}));

vi.mock('#infrastructure/db-pool', () => ({
  getDbPool: mockGetDbPool,
}));

import { getConversationLogSummaries } from '#infrastructure/repositories/conversation-log-repository';

interface QueryCall {
  sql: string;
  params?: unknown[];
}

function createMockPool(options?: { rows?: unknown[]; rowCounts?: number[] }) {
  const calls: QueryCall[] = [];
  const clientCalls: QueryCall[] = [];
  const rowCounts = [...(options?.rowCounts ?? [])];
  const client = {
    async query(sql: string, params?: unknown[]) {
      clientCalls.push({ sql, params });
      return {
        rows: options?.rows ?? [],
        rowCount: rowCounts.shift() ?? 0,
      };
    },
    release: vi.fn(),
  };
  const pool = {
    async query(sql: string, params?: unknown[]) {
      calls.push({ sql, params });
      return {
        rows: options?.rows ?? [],
        rowCount: rowCounts.shift() ?? 0,
      };
    },
    async connect() {
      return client;
    },
  };
  mockGetDbPool.mockReturnValue(pool);
  return { calls, clientCalls, client };
}

describe('conversation log repository', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('builds summary pagination filters without selecting payload columns', async () => {
    const { calls } = createMockPool();

    await getConversationLogSummaries(
      'web:user-1',
      20,
      '2026-05-27T00:00:00.000Z',
    );

    expect(calls[0]?.sql).toContain('FROM turn_logs');
    expect(calls[0]?.sql).not.toContain('conversation_log_payloads');
    expect(calls[0]?.sql).toContain('created_at < $4');
    expect(calls[0]?.sql).not.toMatch(/trace_events|agent_graph|transcript/);
    expect(calls[0]?.sql).toContain('s.deleted_at IS NULL');
    expect(calls[0]?.sql).toContain('f.deleted_at IS NULL');
    expect(calls[0]?.sql).toContain('q.deleted_at IS NULL');
    expect(calls[0]?.params).toEqual([
      'web:user-1',
      20,
      TOOL_MARKUP_PATTERN,
      '2026-05-27T00:00:00.000Z',
    ]);
  });

  it('filters global summaries before paging and keeps search input parameterized', async () => {
    const { calls } = createMockPool();
    await getConversationLogSummaries(undefined, 21, undefined, {
      q: 'some-model',
      source: 'tools',
      since: '2026-02-01T00:00:00Z',
      offset: 20,
    });
    expect(calls[0].params).toEqual([
      null,
      21,
      'some-model',
      '2026-02-01T00:00:00Z',
      TOOL_MARKUP_PATTERN,
      20,
    ]);
    expect(calls[0].sql).toContain('tool_call_count > 0');
    expect(calls[0].sql).toContain('OFFSET $6');
    expect(calls[0].sql).not.toContain('some-model');
  });
});

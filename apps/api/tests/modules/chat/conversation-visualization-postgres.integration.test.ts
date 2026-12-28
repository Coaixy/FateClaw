import { beforeEach, expect, it, vi } from 'vitest';
import type { VisualizationCommand } from '@fateclaw/contracts/agent/visualization';
import { visualizationReference } from '@fateclaw/contracts/visualization';

vi.mock('#infrastructure/logger', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('#infrastructure/config', () => ({
  JWT_SECRET: 'synthetic-visualization-root',
}));

import { getDbPool } from '#infrastructure/db-pool';
import { InactiveConversationRequestError } from '#infrastructure/repositories/conversation-tool-repository';
import {
  executeConversationVisualization,
  resolveMessageVisualizations,
} from '#modules/chat/conversation-visualization-service';

import { isolatedDatabase } from '../../isolated-db.js';
const requestId = 'synthetic-request';
const executionId = 'synthetic-execution';

function request(): VisualizationCommand {
  return {
    epoch: 1,
    requestId,
    executionId,
    operation: {
      toolCallId: 'draw-1',
      type: 'vega-lite',
      title: '示例分布',
      summary: '虚构测试数据。',
      spec: {
        data: {
          values: Array.from({ length: 100 }, (_, index) => ({
            category: `row-${index}`,
            count: index,
          })),
        },
        mark: 'bar',
        encoding: {
          x: { field: 'category', type: 'nominal' },
          y: { field: 'count', type: 'quantitative' },
        },
      },
    },
  };
}

isolatedDatabase('conversation visualizations with PostgreSQL', () => {
  beforeEach(async () => {
    await getDbPool().query(`TRUNCATE users CASCADE;
      INSERT INTO users(id,created_at) VALUES('synthetic-user',now());
      INSERT INTO chat_sessions(id,user_id) VALUES('synthetic-session','synthetic-user');
      INSERT INTO messages(id,session_id,user_id,role,content) VALUES('q','synthetic-session','synthetic-user','user','画图');
      INSERT INTO turns(request_id,execution_id,execution_epoch,owner_user_id,session_id,user_message_id,state,input,runtime,memory_scope,lease_until,deadline_at)
      VALUES('synthetic-request','synthetic-execution',1,'synthetic-user','synthetic-session','q','running','{}','{}','{"contextGeneration":0}',now()+interval '1 minute',now()+interval '5 minutes')`);
  });

  it('commits one complete artifact across concurrent retries and hydrates references in answer order', async () => {
    const original = request();
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        executeConversationVisualization({
          ...original,
          epoch: 1,
        }),
      ),
    );
    for (const result of results) expect(result).toEqual(results[0]);
    const first = results[0];
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error('Expected a saved artifact');
    const stored = await getDbPool().query(
      "SELECT artifacts FROM messages WHERE role='assistant'",
    );
    expect(stored.rowCount).toBe(1);
    expect(JSON.stringify(stored.rows[0].artifacts).length).toBeGreaterThan(
      2000,
    );
    expect(stored.rows[0].artifacts[0].artifactData.spec).toEqual(
      original.operation.spec,
    );
    const second = await executeConversationVisualization({
      ...original,
      operation: {
        ...original.operation,
        toolCallId: 'draw-2',
        title: '另一张图',
      },
    });
    if (!second.ok) throw new Error('Expected another saved artifact');
    const content = `说明\n\n${visualizationReference(second.artifact.id)}\n\n分析\n\n${visualizationReference(first.artifact.id)}`;
    const entries = await resolveMessageVisualizations(
      'synthetic-user',
      'synthetic-session',
      content,
      getDbPool(),
    );
    expect(entries.map((entry) => entry.artifactTitle)).toEqual([
      '另一张图',
      '示例分布',
    ]);
    expect(
      await resolveMessageVisualizations(
        'synthetic-user',
        'another-session',
        content,
        getDbPool(),
      ),
    ).toEqual([]);
    expect(
      await resolveMessageVisualizations(
        'another-account',
        'synthetic-session',
        content,
        getDbPool(),
      ),
    ).toEqual([]);
    const conflict = await executeConversationVisualization({
      ...original,
      operation: { ...original.operation, title: 'Changed' },
    });
    expect(conflict).toMatchObject({
      ok: false,
      code: 'VISUALIZATION.CALL_CONFLICT',
    });
  });

  it('persists SVG as a complete artifact and hydrates it with the referencing answer', async () => {
    const original = request();
    const spec =
      '<svg viewBox="0 0 480 240"><circle cx="120" cy="120" r="60" fill="var(--color-surface-soft)"/><text x="100" y="128" font-size="24">木</text></svg>';
    const result = await executeConversationVisualization({
      ...original,
      operation: { ...original.operation, type: 'svg', spec },
    });
    if (!result.ok) throw new Error(result.error);
    const entries = await resolveMessageVisualizations(
      'synthetic-user',
      'synthetic-session',
      visualizationReference(result.artifact.id),
      getDbPool(),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].artifactData).toEqual({
      title: original.operation.title,
      summary: original.operation.summary,
      type: 'svg',
      spec,
      id: result.artifact.id,
      version: 1,
    });
  });

  it.each([
    "UPDATE turns SET state='result_ready'",
    'UPDATE turns SET cancel_requested_at=now()',
    "UPDATE turns SET deadline_at=now()-interval '1 second'",
    "UPDATE turns SET execution_id='another-execution'",
    'UPDATE turns SET execution_epoch=execution_epoch+1',
    'UPDATE chat_sessions SET deleted_at=now()',
  ])('rejects inactive ownership before persisting: %s', async (sql) => {
    await getDbPool().query(sql);
    await expect(
      executeConversationVisualization(request()),
    ).rejects.toBeInstanceOf(InactiveConversationRequestError);
    expect(
      (
        await getDbPool().query(
          "SELECT id FROM messages WHERE role='assistant'",
        )
      ).rowCount,
    ).toBe(0);
  });

  it('parses Mermaid in isolation and rejects malformed syntax and invalid chart schemas', async () => {
    const original = request();
    const valid = await executeConversationVisualization({
      ...original,
      operation: {
        ...original.operation,
        type: 'mermaid',
        spec: 'flowchart LR\nA["盘面"] --> B["依据"]',
      },
    });
    expect(valid.ok).toBe(true);
    const broken = await executeConversationVisualization({
      ...original,
      operation: {
        ...original.operation,
        type: 'mermaid',
        spec: 'flowchart LR\nA[broken',
      },
    });
    expect(broken).toMatchObject({
      ok: false,
      code: 'VISUALIZATION.INVALID_SPEC',
    });
    const schema = await executeConversationVisualization({
      ...original,
      operation: {
        ...original.operation,
        type: 'vega-lite',
        spec: {
          data: { values: [] },
          mark: 'bar',
          encoding: { x: { field: 'x', type: 'invalid' } },
        },
      },
    });
    expect(schema).toMatchObject({
      ok: false,
      code: 'VISUALIZATION.INVALID_SPEC',
    });
    const expression = await executeConversationVisualization({
      ...original,
      operation: {
        ...original.operation,
        type: 'vega-lite',
        spec: {
          data: { values: [{ count: 1 }] },
          mark: 'bar',
          transform: [{ filter: 'datum.count >' }],
        },
      },
    });
    expect(expression).toMatchObject({
      ok: false,
      code: 'VISUALIZATION.INVALID_SPEC',
    });
    expect(
      (
        await getDbPool().query(
          "SELECT id FROM messages WHERE role='assistant'",
        )
      ).rowCount,
    ).toBe(1);
  });
});

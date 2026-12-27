import { describe, expect, it, vi } from 'vitest';

vi.mock('#modules/chat/paipan-runtime', () => ({
  isDirectPaipanSkill: (skill: string) => skill === 'qimen-paipan',
}));

import {
  toMessageDto,
  toSharedChatSessionDto,
} from '#contracts-adapter/chat-contract';
import { buildSessionBoardContexts } from '#modules/chat/active-board-context';
import type { NewMessage } from '#shared/types';

describe('historical Qimen exports', () => {
  it('returns the same refreshed text for copying and AI reading without rewriting storage', () => {
    const originalContext = JSON.stringify([
      { skill: 'other-skill', output: 'Keep this text verbatim.' },
      {
        skill: 'qimen-paipan',
        output: 'Legacy incomplete text',
        artifactData: {
          盘式: '鸣法',
          值符值使: { 值符天干: ['甲申', '庚'] },
          神: { 艮: '符' },
          天乙: '庚',
          长生运: { 天盘: { 艮: { 天干: '庚', 长生: { 寅: '绝' } } } },
        },
      },
    ]);
    const message: NewMessage = {
      id: 'historical-chart',
      account_id: 'web:user-1',
      sender: 'assistant',
      sender_name: 'assistant',
      content: '',
      timestamp: '2026-10-01T00:00:00.000Z',
      is_bot_message: true,
      tool_context: originalContext,
    };
    const [{ promptText }] = buildSessionBoardContexts([message]);
    const owned = toMessageDto(message);
    const shared = toSharedChatSessionDto({
      session: {
        id: 'session-1',
        user_id: 'user-1',
        account_id: 'web:user-1',
        title: 'Qimen',
        created_at: message.timestamp,
        updated_at: message.timestamp,
        deleted_at: null,
      },
      messages: [message],
    }).messages[0];

    for (const dto of [owned, shared]) {
      const entries = JSON.parse(dto.tool_context!);
      const chart = entries.find(
        (e: { skill: string }) => e.skill === 'qimen-paipan',
      );
      expect(chart.output).toBe(promptText);
      expect(chart.output).toContain('神 值符');
      expect(chart.output).toContain('天乙：庚');
      expect(chart.output).toContain('艮宫（庚）：寅:绝');
      if (dto === owned)
        expect(entries[0]).toEqual(JSON.parse(originalContext)[0]);
      else expect(entries).toHaveLength(1);
    }
    expect(message.tool_context).toBe(originalContext);
  });

  it.each(['invalid JSON', 'null', '{}', '[null]'])(
    'retains malformed historical context safely: %s',
    (tool_context) => {
      const dto = toMessageDto({
        id: 'message-1',
        account_id: 'web:user-1',
        sender: 'assistant',
        sender_name: 'assistant',
        content: '',
        timestamp: '',
        tool_context,
      });
      expect(dto.tool_context).toBe(tool_context);
    },
  );
});

it.each(['thinking', 'tool_trace'])(
  'projects legacy %s without raw arguments and leaves stored history intact',
  (kind) => {
    const row = {
      id: 'old',
      is_bot_message: true,
      content: 'private text',
      tool_context: 'private source',
      metadata: { kind, tool_name: 'read', tool_args: 'private path' },
    } as NewMessage;
    const dto = toMessageDto(row);
    expect(dto.metadata?.kind).toBe('tool_trace');
    expect(JSON.stringify(dto)).not.toContain('private');
    expect(row.content).toBe('private text');
  },
);

it('projects malformed historical bot responses as recoverable failures without altering user text or the old ledger', () => {
  const body =
    '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="create_paipan">userConfirmed';
  const raw: NewMessage = {
    id: 'original',
    account_id: 'web:user-1',
    sender: 'assistant',
    sender_name: 'assistant',
    is_bot_message: true,
    timestamp: '2026-12-26T15:07:03Z',
    metadata: { kind: 'final', actual_charge_coins: 0.24 },
    content: body,
  };
  const dto = toMessageDto(raw);
  const shared = toSharedChatSessionDto({
    session: {
      id: 'session-1',
      account_id: 'web:user-1',
      user_id: 'user-1',
      title: 'test',
      created_at: raw.timestamp,
      updated_at: raw.timestamp,
      deleted_at: null,
    },
    messages: [raw],
  }).messages[0];
  for (const msg of [dto, shared]) {
    expect(msg.metadata?.kind).toBe('error');
    expect(msg.content).not.toMatch(/DSML|create_paipan|userConfirmed|不扣/);
  }
  expect(dto.metadata?.actual_charge_coins).toBe(0.24);
  expect(raw.content).toBe(body);
  expect(toMessageDto({ ...raw, is_bot_message: false }).content).toBe(body);
});

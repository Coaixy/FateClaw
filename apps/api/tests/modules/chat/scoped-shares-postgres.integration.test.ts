import { beforeAll, it, expect } from 'vitest';
import { isolatedDatabase } from '../../isolated-db.js';
import {
  listShareLinks,
  previewShare,
  shareOwnedChatSessionForUser,
  revokeShare,
} from '#modules/chat/scoped-shares';
import { getSharedChatSessionByShareToken } from '#modules/chat/chat-session-service';
import {
  archiveChatSession,
  restoreArchivedChatSession,
} from '#infrastructure/repositories/chat-repository';
import type { ShareScopeDto } from '@fateclaw/contracts/chat';

isolatedDatabase('expiring reviewed conversation shares', (db) => {
  const scope: ShareScopeDto = {
    message_ids: ['u', 'a', 'b'],
    include_questions: false,
    include_charts: false,
    hide_personal: true,
    mask_terms: ['阿明'],
    follow: false,
    days: 7,
  };
  const sid = 'session-temp-demo';
  async function add(
    id: string,
    text: string,
    bot = true,
    kind = bot ? 'final' : '',
  ) {
    await db().query(
      `INSERT INTO messages(id,session_id,user_id,account_id,sender,sender_name,timestamp,content,is_bot_message,metadata,tool_context) VALUES($1,$2,'owner','web:owner','owner','个人名',now(),$3,$4,$5,$6)`,
      [
        id,
        sid,
        text,
        bot,
        kind ? { kind, request_id: 'private' } : null,
        kind === 'board_result'
          ? JSON.stringify([
              {
                skill: 'iching-paipan',
                output: '盘面内容',
                chartInput: { private: true },
              },
            ])
          : null,
      ],
    );
  }
  beforeAll(async () => {
    await db().query(
      `INSERT INTO users(id,created_at) VALUES('owner',now()),('other',now());INSERT INTO chat_sessions(id,user_id,account_id,title) VALUES('session-temp-demo','owner','web:owner','私密标题');`,
    );
    await add('u', '私密题目', false);
    await add('a', '阿明出生于 1990-02-06 08:20，答复');
    await add('b', '排盘', true, 'board_result');
  });
  async function create(options = scope) {
    const preview = await previewShare('owner', sid, options);
    if (!preview.ok) throw Error(preview.error);
    const result = await shareOwnedChatSessionForUser(
      'owner',
      sid,
      options,
      preview.data.digest,
    );
    if (!result.ok) throw Error(result.error);
    return result.data;
  }
  it('previews with no writes, rejects stale scopes and never exposes excluded data', async () => {
    const preview = await previewShare('owner', sid, scope);
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(await listShareLinks('owner', sid)).toHaveLength(0);
    expect(preview.data.view.messages).toHaveLength(1);
    expect(JSON.stringify(preview.data.view)).not.toMatch(
      /阿明|1990|08:20|私密|盘面内容|个人名|owner|private/,
    );
    expect(
      await shareOwnedChatSessionForUser(
        'owner',
        sid,
        { ...scope, follow: true },
        preview.data.digest,
      ),
    ).toMatchObject({ ok: false, statusCode: 409 });
    expect((await previewShare('other', sid, scope)).ok).toBe(false);
    expect(
      (await previewShare('owner', sid, { ...scope, message_ids: ['foreign'] }))
        .ok,
    ).toBe(false);
  });
  it('keeps separate fixed and opted-in live scopes after more messages; revokes independently', async () => {
    const fixed = await create(),
      live = await create({ ...scope, follow: true });
    await add('u2', '追问', false);
    await add('a2', '阿明再答');
    const read = async (token: string) => {
      const data = await getSharedChatSessionByShareToken(token);
      if (!data.ok) throw Error(data.error);
      return data.data;
    };
    expect((await read(fixed.share_token)).messages).toHaveLength(1);
    const view = await read(live.share_token);
    expect(view.messages).toHaveLength(2);
    expect(view.messages[1].content).toBe('〔已隐藏〕再答');
    expect(await revokeShare('other', sid, live.link_id!)).toBe(false);
    expect(await revokeShare('owner', sid, live.link_id!)).toBe(true);
    expect((await getSharedChatSessionByShareToken(live.share_token)).ok).toBe(
      false,
    );
    expect((await read(fixed.share_token)).messages).toHaveLength(1);
    await db().query(
      "UPDATE chat_shares SET expires_at=now()-interval '1 minute'",
    );
    expect((await getSharedChatSessionByShareToken(fixed.share_token)).ok).toBe(
      false,
    );
  });
  it('removes a link on archive, even after restore, or removing its source', async () => {
    const one = await create();
    await archiveChatSession(sid);
    await restoreArchivedChatSession({ userId: 'owner', sessionId: sid });
    expect((await getSharedChatSessionByShareToken(one.share_token)).ok).toBe(
      false,
    );
    const next = await create();
    await db().query("UPDATE messages SET deleted_at=now() WHERE id='a'");
    expect((await getSharedChatSessionByShareToken(next.share_token)).ok).toBe(
      false,
    );
  });
});

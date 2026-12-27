import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type {
  MessageDto,
  ChatSessionShareResponseDto,
  ShareLinkDto,
  SharedChatSessionDto,
  ShareScopeDto,
  SharePreviewDto,
} from '@fateclaw/contracts/chat';
import {
  toChatSessionDto,
  toSharedChatSessionDto,
} from '#contracts-adapter/chat-contract';
import { getDbPool } from '#infrastructure/db-pool';
import { transaction } from '#infrastructure/transaction';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import type { ChatSession, NewMessage } from '#shared/types';

const digest = (v: string) => createHash('sha256').update(v).digest('hex');
const expired = () => fail(404, '分享链接不存在或已失效');
type Policy = Omit<ShareScopeDto, 'message_ids'>;
function valid(scope?: ShareScopeDto): scope is ShareScopeDto {
  if (!scope || typeof scope !== 'object') return false;
  const {
    message_ids: ids,
    mask_terms: terms,
    days,
    follow,
    include_questions,
    include_charts,
    hide_personal,
  } = scope;
  return (
    Array.isArray(ids) &&
    ids.length > 0 &&
    ids.length <= 100 &&
    new Set(ids).size === ids.length &&
    ids.every(
      (x) => typeof x === 'string' && x.length > 0 && x.length <= 256,
    ) &&
    [1, 7, 30].includes(days) &&
    [follow, include_questions, include_charts, hide_personal].every(
      (x) => typeof x === 'boolean',
    ) &&
    Array.isArray(terms) &&
    terms.length <= 20 &&
    terms.every((x) => typeof x === 'string' && x.trim() && x.length <= 80) &&
    !(include_charts && (hide_personal || terms.length > 0))
  );
}
function redact(text: string, policy: Policy) {
  let value = text;
  for (const term of policy.mask_terms)
    value = value.split(term.trim()).join('〔已隐藏〕');
  if (policy.hide_personal) {
    value = value
      .replace(/[\w.+-]{1,64}@[\w.-]{1,128}\.[a-z]{2,24}/gi, '〔邮箱〕')
      .replace(/(?:\+?86[- ]?)?1[3-9]\d{9}/g, '〔手机〕')
      .replace(
        /(?:\d{4}|[〇零一二三四五六七八九]{4})(?:[年./-]\s*(?:\d{1,2}|[一二三四五六七八九十冬腊正]{1,3})[月./-])(?:\d{1,2}|[初一二三四五六七八九十廿]{1,3})(?:[日号])?/g,
        '〔日期〕',
      )
      .replace(
        /\d{1,2}[:时点]\s*\d{1,2}(?:分|:\d{2})?|(?:[子丑寅卯辰巳午未申酉戌亥]|\d{1,2})时/g,
        '〔时间〕',
      )
      .replace(
        /(?:[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥][年月日时]?\s*){4}/g,
        '〔四柱〕',
      );
  }
  return value;
}

// Use the same projection in the preview, the saved snapshot and any
// explicitly enabled updates. Never copy the owner's title, identity or usage.
function project(
  session: ChatSession,
  rows: NewMessage[],
  policy: Policy,
  start = 0,
): MessageDto[] {
  const publicRows = toSharedChatSessionDto({
    session,
    messages: rows,
  }).messages;
  return publicRows
    .filter((m) => {
      const kind = m.metadata?.kind;
      if (
        !policy.include_charts &&
        [
          'board_result',
          'board_request',
          'user_pasted_board',
          'visualization_result',
        ].includes(kind ?? '')
      )
        return false;
      return policy.include_questions || m.is_bot_message;
    })
    .map((m, i) => ({
      ...m,
      id: 'part-' + (start + i + 1),
      sender_name: m.is_bot_message ? '守义' : '提问者',
      content: redact(m.content, policy),
      tool_context: policy.include_charts ? m.tool_context : null,
    }));
}

async function build(
  db: PoolClient,
  user: string,
  sid: string,
  scope: ShareScopeDto,
) {
  const {
    rows: [session],
  } = await db.query<ChatSession & { boundary: string }>(
    `SELECT s.*,
 COALESCE((SELECT max(session_sequence) FROM messages WHERE session_id=s.id AND account_id=s.account_id),0) AS boundary
 FROM chat_sessions s WHERE s.id=$1 AND s.user_id=$2 AND s.account_id='web:'||$2 AND s.deleted_at IS NULL FOR SHARE`,
    [sid, user],
  );
  if (!session) return;
  const { rows } = await db.query<NewMessage>(
    `SELECT * FROM messages WHERE session_id=$1 AND account_id=$2 AND id=ANY($3::text[]) AND deleted_at IS NULL AND (user_id=$4 OR user_id IS NULL) AND session_sequence<=$5 ORDER BY session_sequence FOR SHARE`,
    [sid, session.account_id, scope.message_ids, user, session.boundary],
  );
  if (rows.length !== scope.message_ids.length) return;
  const {
    include_charts,
    include_questions,
    hide_personal,
    mask_terms,
    days,
    follow,
  } = scope;
  const policy = {
    include_charts,
    include_questions,
    hide_personal,
    mask_terms,
    days,
    follow,
  };
  const messages = project(session, rows, policy);
  if (!messages.length) return;
  const view: SharedChatSessionDto = {
    id: 'shared',
    title: '分享的对话',
    created_at: messages[0].timestamp,
    updated_at: messages.at(-1)!.timestamp,
    messages,
  };
  const preview = {
    view,
    digest: digest(
      JSON.stringify([
        user,
        sid,
        scope.message_ids,
        policy,
        view,
        follow ? session.boundary : null,
      ]),
    ),
  };
  return { session, policy, preview };
}

export async function previewShare(
  user: string,
  sid: string,
  scope: ShareScopeDto,
): Promise<ServiceResult<SharePreviewDto>> {
  if (!valid(scope))
    return fail(400, '请选择 1 至 100 条消息。隐藏个人信息时不能公开原盘。');
  return transaction(async (db) => {
    const result = await build(db, user, sid, scope);
    return result
      ? ok(result.preview)
      : fail(400, '没有可分享的内容，请检查消息范围和隐藏选项。');
  });
}

export async function shareOwnedChatSessionForUser(
  user: string,
  sid: string,
  scope?: ShareScopeDto,
  accepted?: string,
): Promise<ServiceResult<ChatSessionShareResponseDto>> {
  if (!valid(scope) || !accepted || typeof accepted !== 'string')
    return fail(400, '请先预览并确认分享范围。');
  return transaction(async (db) => {
    const data = await build(db, user, sid, scope);
    if (!data || data.preview.digest !== accepted)
      return fail(409, '内容或分享设置已变化，请重新预览。');
    const token = 'v2_' + randomBytes(24).toString('base64url'),
      id = randomUUID();
    const {
      rows: [saved],
    } = await db.query(
      `INSERT INTO chat_shares(id,token_hash,session_id,owner_id,message_ids,through_sequence,snapshot,policy,expires_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+$9::integer*interval '1 day') RETURNING expires_at`,
      [
        id,
        digest(token),
        sid,
        user,
        scope.message_ids,
        data.session.boundary,
        data.preview.view,
        data.policy,
        scope.days,
      ],
    );
    return ok({
      link_id: id,
      share_token: token,
      expires_at: saved.expires_at.toISOString(),
      share_url_path: '/ai-chat/share?token=' + encodeURIComponent(token),
      session: toChatSessionDto({ ...data.session, share_active: true }),
    });
  });
}

export async function readScopedShare(
  token: string,
): Promise<ServiceResult<SharedChatSessionDto>> {
  return transaction(async (db) => {
    const {
      rows: [row],
    } = await db.query<
      ChatSession & {
        snapshot: SharedChatSessionDto;
        policy: Policy;
        through_sequence: string;
      }
    >(
      `SELECT s.*,l.snapshot,l.policy,l.through_sequence FROM chat_shares l JOIN chat_sessions s ON s.id=l.session_id AND s.user_id=l.owner_id WHERE l.token_hash=$1 AND l.expires_at>clock_timestamp() AND s.deleted_at IS NULL FOR SHARE OF s,l`,
      [digest(token)],
    );
    if (!row) return expired();
    const { snapshot, policy } = row;
    if (policy.follow) {
      const { rows } = await db.query<NewMessage>(
        `SELECT * FROM messages WHERE session_id=$1 AND account_id=$2 AND session_sequence>$3 AND deleted_at IS NULL AND (user_id=$4 OR user_id IS NULL) ORDER BY session_sequence`,
        [row.id, row.account_id, row.through_sequence, row.user_id],
      );
      const appended = project(row, rows, policy, snapshot.messages.length);
      snapshot.messages.push(...appended);
      snapshot.updated_at = snapshot.messages.at(-1)!.timestamp;
    }
    return ok(snapshot);
  });
}

export async function listShareLinks(
  user: string,
  sid: string,
): Promise<ShareLinkDto[]> {
  const { rows } = await getDbPool().query<ShareLinkDto>(
    `SELECT l.id,l.created_at,l.expires_at,jsonb_array_length(l.snapshot->'messages') AS count,
 (l.policy->>'follow')::boolean AS follow,(l.policy->>'include_questions')::boolean AS include_questions,
 (l.policy->>'include_charts')::boolean AS include_charts,false AS legacy
 FROM chat_shares l JOIN chat_sessions c ON c.id=l.session_id AND c.user_id=l.owner_id
 WHERE l.session_id=$1 AND l.owner_id=$2 AND c.deleted_at IS NULL AND l.expires_at>now()
 UNION ALL SELECT 'legacy',coalesce(share_created_at,created_at),NULL,0,false,true,true,true FROM chat_sessions
 WHERE id=$1 AND user_id=$2 AND share_token IS NOT NULL AND deleted_at IS NULL ORDER BY created_at DESC`,
    [sid, user],
  );
  return rows;
}

export async function revokeShare(user: string, sid: string, id: string) {
  const pool = getDbPool();
  const result =
    id === 'legacy'
      ? await pool.query(
          'UPDATE chat_sessions SET share_token=NULL,share_created_at=NULL,share_through_sequence=NULL WHERE id=$1 AND user_id=$2 AND share_token IS NOT NULL',
          [sid, user],
        )
      : await pool.query(
          'DELETE FROM chat_shares WHERE id=$1 AND session_id=$2 AND owner_id=$3',
          [id, sid, user],
        );
  return Boolean(result.rowCount);
}

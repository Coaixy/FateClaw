import { CHART_TITLES } from '@fateclaw/contracts/agent';
import {
  boardIdentity,
  boardLabel,
  type BoardSearchDto,
  type BoardSearchPageDto,
} from '@fateclaw/contracts/chat';
import { getDbPool } from '#infrastructure/db-pool';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import { parseStoredSkillContext } from './active-board-context.js';

function day(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return false;
  const date = new Date(value + 'T00:00:00Z');
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}
function valid(input: BoardSearchDto) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  if (
    (input.bookmarked !== undefined && typeof input.bookmarked !== 'boolean') ||
    (input.tag !== undefined &&
      (typeof input.tag !== 'string' || input.tag.length > 24))
  )
    return false;
  const { query, skill, before, from, to } = input;
  if (query !== undefined && (typeof query !== 'string' || query.length > 128))
    return false;
  if (
    skill !== undefined &&
    (typeof skill !== 'string' ||
      (skill !== 'pasted' && !Object.hasOwn(CHART_TITLES, skill)))
  )
    return false;
  for (const date of [from, to])
    if (date !== undefined && (typeof date !== 'string' || !day(date)))
      return false;
  if (from && to && from > to) return false;
  return (
    before === undefined ||
    !!(
      before &&
      typeof before.id === 'string' &&
      before.id.length <= 256 &&
      typeof before.at === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(before.at) &&
      day(before.at.slice(0, 10)) &&
      Number.isFinite(Date.parse(before.at))
    )
  );
}
type Candidate = {
  id: string;
  at: string;
  session_id: string;
  title: string;
  tool_context: string;
  question: string | null;
  tags: string[] | null;
  note: string;
  revision: number;
};
const pageSize = 20,
  scanSize = 80;
export async function searchOwnedBoards(
  userId: string,
  input: BoardSearchDto,
): Promise<ServiceResult<BoardSearchPageDto>> {
  if (!valid(input)) return fail(400, '请检查术数、关键词或日期范围');
  const { query, skill, before, from, to } = input;
  const terms = query?.toLowerCase().trim().split(/\s+/) ?? [];
  // Bound decoding of old, unindexed tool_context text and preserve PostgreSQL
  // microseconds for keyset pagination. Keywords stay out of URLs and logs.
  const { rows } = await getDbPool().query<Candidate>(
    `
 SELECT m.id,m.session_id,s.title,m.tool_context,b.tags,b.note,b.revision,to_char(m.timestamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at,
    (SELECT left(u.content,4096) FROM messages u WHERE u.session_id=m.session_id AND u.account_id=m.account_id
      AND u.deleted_at IS NULL AND NOT u.is_bot_message AND (u.user_id=$1 OR u.user_id IS NULL)
      AND (u.metadata->>'request_id'=m.metadata->>'request_id' OR
        (m.metadata->>'workflow'='direct_paipan' AND u.session_sequence>m.session_sequence AND COALESCE(u.metadata->>'kind','')=''))
      ORDER BY u.session_sequence LIMIT 1) AS question
 FROM messages m JOIN chat_sessions s ON s.id=m.session_id AND s.account_id=m.account_id
 LEFT JOIN chart_bookmarks b ON b.owner_id=s.user_id AND b.session_id=s.id AND b.account_id=m.account_id AND b.message_id=m.id
 WHERE (NOT $7::boolean OR b.message_id IS NOT NULL) AND ($8::text IS NULL OR $8=ANY(b.tags))
 AND s.user_id=$1 AND s.account_id='web:'||$1 AND s.deleted_at IS NULL AND s.id NOT LIKE 'openapi:%'
 AND (m.user_id=$1 OR m.user_id IS NULL) AND m.deleted_at IS NULL AND m.tool_context IS NOT NULL
 AND ($2::timestamptz IS NULL OR (m.timestamp,m.id)<($2,$3::text))
 AND ($4::date IS NULL OR m.timestamp>=($4::date::timestamp AT TIME ZONE 'Asia/Shanghai'))
 AND ($5::date IS NULL OR m.timestamp<(($5::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai'))
 ORDER BY m.timestamp DESC,m.id DESC LIMIT $6`,
    [
      userId,
      before?.at ?? null,
      before?.id ?? null,
      from ?? null,
      to ?? null,
      scanSize + 1,
      input.bookmarked ?? false,
      input.tag?.trim() || null,
    ],
  );
  const items: BoardSearchPageDto['items'] = [];
  let next: BoardSearchPageDto['next'];
  for (const [i, row] of rows.entries()) {
    const entry = parseStoredSkillContext(row.tool_context).find(
      (x) =>
        Object.hasOwn(CHART_TITLES, x.skill) ||
        x.skill.startsWith('user-pasted-board::'),
    );
    if (
      entry &&
      (!skill ||
        entry.skill === skill ||
        (skill === 'pasted' && entry.skill.startsWith('user-pasted-board::')))
    ) {
      const identity = boardIdentity(
        entry.skill,
        entry.artifactData,
        entry.artifactTitle,
      );
      const haystack = [
        row.title,
        row.question,
        row.note,
        row.tags?.join(' '),
        boardLabel(identity),
        entry.output.slice(0, 8192),
      ]
        .join(' ')
        .toLowerCase();
      if (terms.every((term) => haystack.includes(term)))
        items.push({
          ...identity,
          ...(row.tags
            ? {
                bookmark: {
                  tags: row.tags,
                  note: row.note,
                  revision: row.revision,
                },
              }
            : {}),
          source_message_id: row.id,
          session_id: row.session_id,
          session_title: row.title,
          skill: entry.skill,
          generation: entry.revision?.generation,
          created_at: row.at,
        });
    }
    if (i + 1 === scanSize || items.length === pageSize) {
      if (i + 1 < rows.length) next = { at: row.at, id: row.id };
      break;
    }
  }
  return ok({ items, ...(next ? { next } : {}) });
}

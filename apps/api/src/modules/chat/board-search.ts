import { CHART_TITLES } from '@fateclaw/contracts/agent';
import {
  boardIdentity,
  boardLabel,
  type BoardSearchDto,
  type BoardSearchPageDto,
} from '@fateclaw/contracts/chat';
import { getDbPool } from '#infrastructure/db-pool';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import {
  versionFields,
  type ChartVersion,
} from '#infrastructure/repositories/chart-repository';
import { validStoredReceipt } from './chart-receipt.js';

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
type Candidate = ChartVersion & {
  at: string;
  session_id: string | null;
  title: string;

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
  const { rows } = await getDbPool().query<Candidate>(
    `
 SELECT ${versionFields},link.session_id,coalesce(link.title,c.title) title,b.tags,b.note,b.revision,link.question,
   to_char(v.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at
 FROM chart_versions v JOIN charts c ON c.id=v.chart_id AND c.user_id=v.user_id
 LEFT JOIN chart_bookmarks b ON b.owner_id=v.user_id AND b.version_id=v.id
 LEFT JOIN LATERAL (
   SELECT s.id AS session_id,s.title, (
     SELECT left(q.content,4096) FROM messages q
     WHERE q.session_id=s.id AND q.role='user' AND q.deleted_at IS NULL AND q.metadata->>'kind' IS DISTINCT FROM 'board_request'
       AND (q.metadata->>'request_id'=m.metadata->>'request_id' OR q.session_sequence>m.session_sequence)
     ORDER BY q.session_sequence LIMIT 1) AS question
   FROM messages m JOIN chat_sessions s ON s.id=m.session_id AND s.user_id=v.user_id
   WHERE m.chart_version_id=v.id AND m.deleted_at IS NULL AND s.deleted_at IS NULL AND NOT s.temporary
   ORDER BY m.timestamp DESC LIMIT 1
 ) link ON true
 WHERE (NOT $7::boolean OR b.version_id IS NOT NULL) AND ($8::text IS NULL OR $8=ANY(b.tags))
 AND v.user_id=$1 AND c.temporary_session_id IS NULL AND c.archived_at IS NULL
 AND ($2::timestamptz IS NULL OR (v.created_at,v.id)<($2,$3::text))
 AND ($4::date IS NULL OR v.created_at>=($4::date::timestamp AT TIME ZONE 'Asia/Shanghai'))
 AND ($5::date IS NULL OR v.created_at<(($5::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai'))
 ORDER BY v.created_at DESC,v.id DESC LIMIT $6`,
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
    const entry = validStoredReceipt(row.entry) ? row.entry : undefined;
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
          chart_id: row.chart_id,
          version_id: row.version_id,
          session_id: row.session_id,
          session_title: row.title,
          skill: entry.skill,
          generation: row.generation,
          created_at: row.at,
        });
    }
    if (i + 1 === scanSize || items.length === pageSize) {
      if (i + 1 < rows.length) next = { at: row.at, id: row.version_id };
      break;
    }
  }
  return ok({ items, ...(next ? { next } : {}) });
}

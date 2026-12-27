import {
  hasToolMarkup,
  legacyBranchAnswer,
  nativeChatQuestions,
} from '@fateclaw/contracts/chat';
import { createHash } from 'node:crypto';
import type { HistoryMessage } from '@fateclaw/contracts/agent';
import { getDbPool } from '#infrastructure/db-pool';
import type { SharedTurn } from './queue.js';

interface Pair {
  id: string;
  question: string;
  answer: string;
  asked: Date;
  answered: Date;
  items?: unknown;
  selected?: number[];
  reply?: string;
  parent_items?: unknown;
}
function visible(text: string) {
  return text
    .replace(/\s*📥\s*[\d.,kKmM]+\s*·\s*📤\s*[\d.,kKmM]+\s*Finished\s*$/u, '')
    .trim();
}
export function projectHistory(pairs: Pair[], budget = 16000) {
  const history: HistoryMessage[] = [];
  let used = 0;
  const previous: Pair[] = [];
  for (const pair of pairs) {
    if (hasToolMarkup(pair.answer)) continue;
    let answer = visible(pair.answer),
      question = pair.question.trim();
    const form = nativeChatQuestions(pair.items);
    const selected =
      pair.selected ??
      (form && pair.reply
        ? legacyBranchAnswer(form, pair.reply)?.path
        : undefined);
    if (form && Array.isArray(selected) && selected.length) {
      answer = selected
        .map((i) => form[i]?.title)
        .filter(Boolean)
        .join('\n');
    }
    const parent = nativeChatQuestions(pair.parent_items);
    if (parent) {
      // Do not replay fields which the previous client required by mistake.
      const choice = legacyBranchAnswer(parent, question);
      if (choice) question = choice.content;
    }
    if (!answer || !question) continue;
    const size = answer.length + question.length;
    if (previous.length || used + size > budget || history.length >= 32) {
      previous.push({ ...pair, question, answer });
      continue;
    }
    used += size;
    history.unshift(
      {
        role: 'user',
        content: question,
        timestamp: new Date(pair.asked).toISOString(),
      },
      {
        role: 'assistant',
        content: answer,
        timestamp: new Date(pair.answered).toISOString(),
      },
    );
  }
  const summary = previous
    .slice(0, 10)
    .reverse()
    .map(
      (p) =>
        '用户提到 ' +
        p.question.slice(0, 140) +
        '\n曾回复 ' +
        visible(p.answer).slice(0, 160),
    )
    .join('\n');
  return { history, summary, covered: previous[0]?.id };
}

// Both messages must be in the same committed turn. Do not infer ownership from
// an account label or fall back to tools, local files or a different audience.
export async function loadTurnHistory(row: SharedTurn) {
  const scope = row.memory_scope!;
  const args = [
    row.session_id,
    row.owner_user_id,
    row.account_id,
    scope.actorKey,
    scope.audienceKey,
    scope.contextAudience ?? '',
    String(scope.contextGeneration),
    String(scope.bindingRevision ?? 1),
    row.created_at,
    row.request_id,
  ];
  const { rows } = await getDbPool().query<Pair>(
    `
   SELECT f.id,u.content question,f.content answer,u.timestamp asked,f.timestamp answered,
    form.items,reply.metadata->'question_path' AS selected,reply.content AS reply,parent.items AS parent_items
   FROM agent_requests a JOIN chat_sessions c ON c.id=a.session_id AND c.user_id=a.owner_user_id AND c.account_id=a.account_id
   JOIN messages u ON u.id=a.user_message_id AND u.account_id=c.account_id AND u.session_id=c.id
   JOIN agent_result_deliveries d ON d.request_id=a.request_id AND d.account_id=a.account_id AND d.delivered
   JOIN messages f ON f.id=d.final_message_id AND f.account_id=c.account_id AND f.session_id=c.id
   LEFT JOIN turn_questions form ON form.request_id=a.request_id AND form.session_id=c.id
   LEFT JOIN agent_requests child ON child.request_id=form.answered_by AND child.session_id=c.id AND child.owner_user_id=c.user_id
   LEFT JOIN messages reply ON reply.id=child.user_message_id AND reply.session_id=c.id AND reply.account_id=c.account_id AND reply.deleted_at IS NULL
   LEFT JOIN turn_questions parent ON parent.request_id=u.metadata->>'answer_to' AND parent.session_id=c.id AND parent.answered_by=a.request_id
   LEFT JOIN LATERAL (SELECT s.identity_snapshot snapshot FROM memory_sources s
     WHERE s.session_id=c.id AND s.account_id=c.account_id AND s.owner_user_id=c.user_id AND s.message_id=u.id
      AND s.source_kind='message' ORDER BY s.revision DESC,s.source_sequence DESC LIMIT 1) src ON true
   WHERE c.id=$1 AND c.user_id=$2 AND c.account_id=$3 AND c.deleted_at IS NULL AND a.state='completed'
   AND a.created_at<=$9 AND a.request_id<>$10 AND u.deleted_at IS NULL AND f.deleted_at IS NULL
   AND u.user_id=c.user_id AND f.user_id=c.user_id AND NOT u.is_bot_message AND f.is_bot_message
   AND f.metadata->>'kind'='final' AND f.metadata->>'request_id'=a.request_id
   AND a.memory_scope->>'ownerUserId'=$2 AND a.memory_scope->>'actorKey'=$4 AND a.memory_scope->>'audienceKey'=$5
   AND a.memory_scope->>'contextAudience'=$6 AND a.memory_scope->>'contextGeneration'=$7
   AND coalesce(a.memory_scope->>'bindingRevision','1')=$8
   AND (src.snapshot IS NULL OR src.snapshot='{}'::jsonb OR
     (src.snapshot->>'actorKey'=$4 AND src.snapshot->>'ownerUserId'=$2 AND src.snapshot->>'audienceKey'=$5
     AND src.snapshot->>'contextAudience'=$6 AND src.snapshot->>'contextGeneration'=$7
     AND coalesce(src.snapshot->>'bindingRevision','1')=$8))
   ORDER BY a.created_at DESC,a.request_id LIMIT 64`,
    args,
  );
  const { history, summary, covered } = projectHistory(
    rows,
    Math.min(
      16000,
      Math.floor((row.runtime.contextWindowTokens ?? 128000) * 0.3),
    ),
  );
  // Rebuild only from currently visible pairs. A cached excerpt is never a grant.
  if (covered && summary && !row.session_id.startsWith('session-temp-')) {
    const digest = createHash('sha256').update(summary).digest('hex');
    await getDbPool().query(
      `INSERT INTO conversation_summaries(session_id,audience,generation,covered_message_id,source_digest,content)
    SELECT $1,$2,$3,$4,$5,$6 WHERE EXISTS(SELECT 1 FROM pi_session_contexts WHERE session_id=$1 AND context_audience=$2 AND context_generation=$3)
    ON CONFLICT(session_id,audience,generation) DO UPDATE SET covered_message_id=$4,source_digest=$5,content=$6,updated_at=now()
    WHERE conversation_summaries.source_digest<>$5`,
      [
        row.session_id,
        scope.contextAudience ?? '',
        scope.contextGeneration,
        covered,
        digest,
        summary,
      ],
    );
  }
  return { history, summary: summary || undefined };
}

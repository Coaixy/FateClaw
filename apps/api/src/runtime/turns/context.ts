import { hasToolMarkup, nativeChatQuestions } from '@fateclaw/contracts/chat';
import {
  chartContext,
  findChartVersion,
  sessionCharts,
} from '#infrastructure/repositories/chart-repository';
import { TurnRejected } from './failures.js';
import type { HistoryMessage } from '@fateclaw/contracts/agent';
import { getDbPool } from '#infrastructure/db-pool';
import type { SharedTurn } from './queue.js';

interface Pair {
  priority?: number;
  id: string;
  question: string;
  answer: string;
  asked: Date;
  answered: Date;
  items?: unknown;
  selected?: number[];
}
export function projectHistory(pairs: Pair[], budget = 16000) {
  const history: HistoryMessage[] = [];
  let used = 0;
  const previous: Pair[] = [];
  const retained: Pair[] = [];
  const compact = (text: string, n: number) =>
    text.length <= n
      ? text
      : text.slice(0, Math.floor(n * 0.65) - 2) +
        '…' +
        text.slice(-Math.floor(n * 0.35));
  for (const pair of pairs
    .slice()
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))) {
    if (hasToolMarkup(pair.answer)) continue;
    let answer = pair.answer.trim(),
      question = pair.question.trim();
    const form = nativeChatQuestions(pair.items);
    const selected = pair.selected;
    if (form && Array.isArray(selected) && selected.length) {
      answer = selected
        .map((i) => form[i]?.title)
        .filter(Boolean)
        .join('\n');
    }
    if (!answer || !question) continue;
    const remaining = budget - used;
    if (remaining < 48 || retained.length >= 16) {
      previous.push({ ...pair, question, answer });
      continue;
    }
    const size = question.length + answer.length;
    const target = Math.min(
      remaining,
      Math.max(800, Math.floor(budget * 0.42)),
    );
    if (size > target) {
      const qSize = Math.min(
        question.length,
        Math.max(Math.floor(target * 0.5), target - answer.length),
      );
      question = compact(question, qSize);
      answer = compact(answer, target - question.length);
    }
    retained.push({ ...pair, question, answer });
    used += question.length + answer.length;
  }
  for (const pair of retained
    .reverse()
    .sort((a, b) => a.asked.getTime() - b.asked.getTime())) {
    history.push(
      {
        role: 'user',
        ...(pair.priority ? { contextPriority: pair.priority } : {}),
        content: pair.question,
        timestamp: new Date(pair.asked).toISOString(),
      },
      {
        role: 'assistant',
        content: pair.answer,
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
        p.answer.slice(0, 160),
    )
    .join('\n')
    .slice(-Math.max(1, Math.min(3000, Math.floor(budget * 0.2))));
  return { history, summary, covered: previous[0]?.id };
}

export async function loadTurnHistory(row: SharedTurn) {
  const scope = row.memory_scope!;
  const db = getDbPool();
  const {
    rows: [question],
  } = await db.query<{ content: string }>(
    `SELECT m.content FROM messages m JOIN chat_sessions s ON s.id=m.session_id AND s.user_id=m.user_id
   WHERE m.id=$1 AND m.user_id=$2 AND m.session_id=$3 AND m.role='user' AND m.deleted_at IS NULL AND s.deleted_at IS NULL
     AND s.memory_context_generation=$4`,
    [
      row.user_message_id,
      row.owner_user_id,
      row.session_id,
      scope.contextGeneration,
    ],
  );
  if (!question) throw new TurnRejected('withdrawn');
  const userMessage = row.input.questionReply
    ? row.input.questionReply.map((x) => x.answer).join('\n')
    : question.content;
  const { rows: references } = await db.query<{
    version_id: string;
    origin: string;
  }>(
    `SELECT version_id,origin FROM turn_charts
    WHERE request_id=$1 AND user_id=$2 ORDER BY position`,
    [row.request_id, row.owner_user_id],
  );
  const boards = [];
  for (const reference of references) {
    const version = await findChartVersion(
      row.owner_user_id,
      reference.version_id,
      row.session_id,
      db,
    );
    const board = version && chartContext(version);
    if (!board) throw new TurnRejected('withdrawn');
    boards.push({
      ...board,
      isCurrent: !boards.length,
      selectedByUser: reference.origin === 'selected',
    });
  }
  if (references.length === 1 && references[0].origin === 'current') {
    for (const chart of await sessionCharts(
      row.owner_user_id,
      row.session_id,
      db,
      { limit: 8 },
    )) {
      if (chart.version_id === references[0].version_id) continue;
      const board = chartContext(chart);
      if (board)
        boards.push({ ...board, isCurrent: false, selectedByUser: false });
    }
  }
  const { rows } = await db.query<Pair>(
    `
    SELECT coalesce(saved.id,f.id) id,u.content question,coalesce(saved.content,f.content) answer,
      u.timestamp asked,coalesce(saved.timestamp,f.timestamp) answered,
      CASE WHEN form.answered_by=$5 THEN 2 WHEN EXISTS(SELECT FROM turn_charts x
        WHERE x.request_id=a.request_id AND x.version_id=ANY($6::text[])) THEN 1 ELSE 0 END AS priority,
      form.items,reply.metadata->'question_path' AS selected
    FROM turns a JOIN chat_sessions c ON c.id=a.session_id AND c.user_id=a.owner_user_id
    JOIN messages u ON u.id=a.user_message_id AND u.role='user' AND u.deleted_at IS NULL
    JOIN messages f ON f.id=a.final_message_id AND f.role='assistant' AND f.deleted_at IS NULL
    LEFT JOIN messages saved ON a.outcome='invalid_output' AND a.decision->>'boardOrigin'='created'
      AND saved.chart_version_id=a.decision->>'board' AND saved.session_id=a.session_id AND saved.chart_version_id=ANY($6::text[])
      AND saved.metadata->>'request_id'=a.request_id AND saved.metadata->>'kind'='board_result' AND saved.deleted_at IS NULL
    LEFT JOIN turn_questions form ON form.request_id=a.request_id
    LEFT JOIN turns child ON child.request_id=form.answered_by AND child.session_id=c.id
    LEFT JOIN messages reply ON reply.id=child.user_message_id AND reply.deleted_at IS NULL
    WHERE c.id=$1 AND c.user_id=$2 AND c.deleted_at IS NULL AND a.state='completed' AND a.created_at<=$4
      AND a.memory_scope->>'contextGeneration'=$3 AND c.memory_context_generation::text=$3
      AND (f.metadata->>'kind'='final' OR saved.id IS NOT NULL)
    ORDER BY priority DESC,a.created_at DESC,a.request_id LIMIT 64`,
    [
      row.session_id,
      row.owner_user_id,
      String(scope.contextGeneration),
      row.created_at,
      row.request_id,
      references.map((x) => x.version_id),
    ],
  );
  const { history, summary } = projectHistory(
    rows,
    Math.min(
      16000,
      Math.floor((row.runtime.contextWindowTokens ?? 128000) * 0.3),
    ),
  );
  return {
    userMessage,
    history,
    summary: summary || undefined,
    sessionBoardContexts: boards,
  };
}

import type {
  MemoryReference,
  MemoryRequestScope,
  MemoryExcerpt,
} from '@fateclaw/contracts/memory';
import { MemoryError } from './domain.js';
import { getMemoryRuntimePolicy } from './policy.js';
import { authorizeMemoryRecall, readMemory } from './retrieval.js';
import { withMemoryTransaction } from './repository.js';

/** The receipt stores pointers only. Recheck the original audience and current source versions at display time. */
export async function turnMemory(owner: string, request: string) {
  const policy = await getMemoryRuntimePolicy();
  return withMemoryTransaction(async (db) => {
    const {
      rows: [row],
    } = await db.query<{ scope: MemoryRequestScope; refs: MemoryReference[] }>(
      `SELECT a.memory_scope AS scope,m.metadata->'memory_references' AS refs
 FROM agent_requests a JOIN chat_sessions s ON s.id=a.session_id AND s.account_id=a.account_id AND s.user_id=a.owner_user_id
 JOIN agent_result_deliveries d ON d.request_id=a.request_id AND d.account_id=a.account_id AND d.delivered
 JOIN messages m ON m.session_id=s.id AND m.account_id=s.account_id AND m.id=d.final_message_id
 JOIN pi_session_contexts c ON c.session_id=s.id AND c.context_audience=coalesce(a.memory_scope->>'contextAudience','')
 AND c.context_generation=(a.memory_scope->>'contextGeneration')::int AND c.reset_revision=s.memory_context_generation
 WHERE a.owner_user_id=$1 AND a.request_id=$2 AND a.account_id='web:'||$1 AND s.deleted_at IS NULL
 AND s.id NOT LIKE 'session-temp-%' AND m.deleted_at IS NULL AND m.metadata->>'request_id'=a.request_id`,
      [owner, request],
    );
    if (!row || row.scope?.ownerUserId !== owner)
      throw new MemoryError('此轮记忆来源不可用', 404, 'MEMORY.NOT_FOUND');
    if (!Array.isArray(row.refs) || !row.refs.length) return { excerpts: [] };
    const context = await authorizeMemoryRecall(db, row.scope, policy);
    if (!context) return { excerpts: [] };
    const result: MemoryExcerpt[] = [];
    for (const reference of row.refs.slice(0, 100)) {
      if (
        !['item', 'source'].includes(reference?.kind) ||
        typeof reference.id !== 'string' ||
        !Number.isInteger(reference.revision)
      )
        continue;
      const { excerpts } = await readMemory(context, [reference]);
      if (excerpts[0]) result.push(excerpts[0]);
    }
    return { excerpts: result };
  });
}

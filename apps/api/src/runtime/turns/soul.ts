import { createHash } from 'node:crypto';
import type { SoulStore } from '@fateclaw/contracts/agent';
import { transaction } from '#infrastructure/transaction';
import type { SharedTurn } from './queue.js';

export function turnSoul(turn: SharedTurn): SoulStore {
  const access = (change?: { content: string; expectedHash: string }) =>
    transaction(async (db) => {
      const {
        rows: [profile],
      } = await db.query<{
        soul_content: string;
        editable: boolean;
      }>(
        `SELECT u.soul_content, u.soul_edit_enabled AND t.input->>'memoryAction'='soul' AS editable
          FROM turns t
          JOIN chat_sessions s ON s.id=t.session_id AND s.user_id=t.owner_user_id
          JOIN users u ON u.id=s.user_id
          JOIN memory_settings m ON m.owner_user_id=u.id AND m.owner_user_id=t.memory_scope->>'ownerUserId'
          WHERE t.request_id=$1 AND t.execution_id=$2 AND t.execution_epoch=$3
            AND t.owner_user_id=$4 AND t.state='running'
            AND t.cancel_requested_at IS NULL AND t.lease_until>clock_timestamp()
            AND t.deadline_at>clock_timestamp() AND s.deleted_at IS NULL AND NOT s.temporary
            AND t.memory_scope->>'profileEnabled'='true'
            AND (t.input->>'skipMemory') IS DISTINCT FROM 'true'
            AND m.epoch=(t.memory_scope->>'epoch')::int
            AND m.revision=(t.memory_scope->>'settingsRevision')::int
            AND s.memory_context_generation=(t.memory_scope->>'contextGeneration')::int
          FOR NO KEY UPDATE OF u,m,s,t`,
        [
          turn.request_id,
          turn.execution_id,
          turn.execution_epoch,
          turn.owner_user_id,
        ],
      );
      if (!profile) throw new Error('当前解读无权访问个人设定');
      if (!change)
        return {
          content: profile.soul_content,
          editable: profile.editable === true,
        };
      if (
        !profile.editable ||
        change.content.length > 50_000 ||
        change.expectedHash !==
          createHash('sha256').update(profile.soul_content).digest('hex')
      )
        return { content: '', editable: false };
      await db.query('UPDATE users SET soul_content=$2 WHERE id=$1', [
        turn.owner_user_id,
        change.content,
      ]);
      return { content: '', editable: true };
    });
  return {
    async read() {
      return (await access()).content;
    },
    async canEdit() {
      return (await access()).editable;
    },
    async update(content, expectedHash) {
      return (await access({ content, expectedHash })).editable;
    },
  };
}

import {
  DEFAULT_MEMORY_RUNTIME_POLICY,
  type MemoryControl,
  type MemoryRuntimePolicy,
} from '@fateclaw/contracts/memory';
import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';
import { MemoryError } from './domain.js';

export async function getMemoryRuntimePolicy(
  db: DbQueryable = getDbPool(),
): Promise<MemoryRuntimePolicy> {
  const { rows } = await db.query<MemoryControl>(
    "SELECT enabled, revision FROM memory_control WHERE id='default'",
  );
  if (!rows[0])
    throw new MemoryError(
      '记忆数据库迁移尚未完成',
      503,
      'MEMORY.MIGRATION_MISSING',
    );
  const { enabled, revision } = rows[0];
  return {
    ...DEFAULT_MEMORY_RUNTIME_POLICY,
    enabled: enabled === true,
    revision: revision ?? 1,
  };
}

export async function saveMemoryRuntimePolicy(
  { enabled, revision }: MemoryControl,
  actor: string,
): Promise<MemoryControl> {
  const db = await getDbPool().connect();
  try {
    await db.query('BEGIN');
    const before = await getMemoryRuntimePolicy(db);
    const saved = { enabled, revision: revision + 1 };
    const result = await db.query(
      "UPDATE memory_control SET enabled=$1, revision=revision+1,updated_at=clock_timestamp() WHERE id='default' AND revision=$2",
      [enabled, revision],
    );
    if (!result.rowCount)
      throw new MemoryError(
        '记忆配置已被其他管理员更新，请刷新后重试',
        409,
        'MEMORY.CONFIG_CONFLICT',
      );
    await db.query(
      "INSERT INTO config_audit_logs(id,actor_user_id,action,target_type,target_key,before_json,after_json) VALUES(gen_random_uuid()::text,$1,'update','memory_control','memory',$2,$3)",
      [
        actor,
        JSON.stringify({ enabled: before.enabled, revision: before.revision }),
        JSON.stringify(saved),
      ],
    );
    await db.query('COMMIT');
    return saved;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

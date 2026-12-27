import type pg from 'pg';

import type { DatabaseMigration } from '#infrastructure/migrations/types';

export const dropDeadFeatureTablesMigration: DatabaseMigration = {
  id: '0073_drop_dead_feature_tables',
  description:
    '删除死功能表：simple_workflow_presets 与 ai_chat 免费/专业额度三表',
  up: async (client: pg.PoolClient): Promise<void> => {
    await client.query('DROP TABLE IF EXISTS public.simple_workflow_presets');

    await client.query('DROP TABLE IF EXISTS public.ai_chat_free_daily_usage');
    await client.query('DROP TABLE IF EXISTS public.ai_chat_free_quota_config');
    await client.query(
      'DROP TABLE IF EXISTS public.ai_chat_professional_daily_usage',
    );
  },
};

import type pg from 'pg';

import type { DatabaseMigration } from '#infrastructure/migrations/types';
import { logger } from '#infrastructure/logger';

export const purgeOrphanBundleSubscriptionsMigration: DatabaseMigration = {
  id: '0072_purge_orphan_bundle_subscriptions',
  description:
    '一次性回收历史失效 bundle（删除/取消分享/下架/移出 skill）遗留的孤儿订阅',
  up: async (client: pg.PoolClient): Promise<void> => {
    const { rows } = await client.query<{
      dead_source_count: number;
      purged_subscription_count: number;
    }>(
      `WITH dead_sources AS (
           DELETE FROM user_skill_subscription_bundle_sources src
           USING user_skill_subscriptions sub
           WHERE src.subscription_id = sub.id
             AND NOT EXISTS (
               SELECT 1
               FROM skill_bundles b
               JOIN skill_bundle_items sbi
                 ON sbi.bundle_id = b.id AND sbi.skill_id = sub.skill_id
               WHERE b.id = src.bundle_id
                 AND b.deleted_at IS NULL
                 AND b.visibility IN ('link_shared', 'shared')
             )
           RETURNING src.subscription_id
         ),
         removable AS (
           SELECT sub.id, sub.skill_id
           FROM user_skill_subscriptions sub
           JOIN (SELECT DISTINCT subscription_id FROM dead_sources) ds
             ON ds.subscription_id = sub.id
           WHERE sub.has_direct_source = false
             AND NOT EXISTS (
               SELECT 1
               FROM user_skill_subscription_bundle_sources other
               JOIN skill_bundles b ON b.id = other.bundle_id
               JOIN skill_bundle_items sbi
                 ON sbi.bundle_id = b.id AND sbi.skill_id = sub.skill_id
               WHERE other.subscription_id = sub.id
                 AND b.deleted_at IS NULL
                 AND b.visibility IN ('link_shared', 'shared')
             )
         ),
         deleted_subscriptions AS (
           DELETE FROM user_skill_subscriptions sub
           USING removable r
           WHERE sub.id = r.id
           RETURNING sub.skill_id
         ),
         decrements AS (
           SELECT skill_id, COUNT(*)::int AS count
           FROM deleted_subscriptions
           GROUP BY skill_id
         ),
         updated AS (
           UPDATE user_custom_skills s
           SET stat_subscriber_count = GREATEST(0, s.stat_subscriber_count - d.count),
               updated_at = NOW()
           FROM decrements d
           WHERE s.id = d.skill_id
           RETURNING s.id
         )
         SELECT
           (SELECT COUNT(*)::int FROM dead_sources) AS dead_source_count,
           (SELECT COUNT(*)::int FROM deleted_subscriptions) AS purged_subscription_count`,
    );
    const deadSourceCount = rows[0]?.dead_source_count ?? 0;
    const purgedSubscriptionCount = rows[0]?.purged_subscription_count ?? 0;
    if (deadSourceCount > 0 || purgedSubscriptionCount > 0) {
      logger.warn(
        { deadSourceCount, purgedSubscriptionCount },
        '一次性回收：清理历史失效 bundle 遗留的孤儿订阅与死来源行',
      );
    }
  },
};

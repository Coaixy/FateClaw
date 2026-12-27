import type pg from 'pg';

import type { DatabaseMigration } from '#infrastructure/migrations/types';

export const dropRemovedFeatureTablesMigration: DatabaseMigration = {
  id: '0074_drop_removed_feature_tables',
  description: '删除已删功能残留表：礼品码/邀请返利/每日签到/技能点赞 共 9 张',
  up: async (client: pg.PoolClient): Promise<void> => {
    await client.query('DROP TABLE IF EXISTS public.gift_code_redemptions');
    await client.query('DROP TABLE IF EXISTS public.gift_codes');

    await client.query('DROP TABLE IF EXISTS public.referral_reward_events');
    await client.query('DROP TABLE IF EXISTS public.user_referrals');
    await client.query('DROP TABLE IF EXISTS public.user_invite_codes');
    await client.query('DROP TABLE IF EXISTS public.referral_config');

    await client.query('DROP TABLE IF EXISTS public.daily_sign_in_records');
    await client.query('DROP TABLE IF EXISTS public.daily_sign_in_config');

    await client.query('DROP TABLE IF EXISTS public.skill_reactions');
  },
};

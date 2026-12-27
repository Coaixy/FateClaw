import type { DatabaseMigration } from '#infrastructure/migrations/types';

// The empty revision originally resolved to these values in application code.
// Preserve it verbatim even if later versions ship different defaults.
export const initialProfileMigration: DatabaseMigration = {
  id: '0114_agent_initial_profile',
  description: 'Persist the original LetFate instructions in Agent history',
  async up(db) {
    await db.query(
      `UPDATE agent_profiles SET profile=$1::jsonb WHERE revision=1 AND profile='{}'::jsonb`,
      [
        JSON.stringify({
          identity: '你是 LetFate 的个人助手，默认名字叫守义。',
          instructions:
            '先理解用户真正想解决的问题。只在缺少关键信息时追问，沿用已经确认的资料。',
          style:
            '回答理性、温和、直接。先回应用户最想知道的事，必要时再展开依据，少用术语和套话。',
          interpretation:
            '先说明盘面事实，再讲解读依据与不确定性，最后给出可操作的建议。用户点名流派时优先采用该流派。',
          tools: '普通聊天无需起盘。解读时先查最相关的技能，已有盘面优先复用。',
        }),
      ],
    );
  },
};

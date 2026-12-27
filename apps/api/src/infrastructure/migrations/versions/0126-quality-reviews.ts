import type { DatabaseMigration } from '#infrastructure/migrations/types';

const samples = [
  [
    'quality-bazi',
    'bazi-paipan',
    '八字固定样例',
    {
      solarDate: '1990-05-15',
      hour: 10,
      minute: 30,
      gender: '男',
      include: ['bazi'],
    },
    'c937f90f8ebd83124af30d61528e4d0b17651536d8be6709057af467cb2c36d5',
    '日柱：庚辰',
  ],
  [
    'quality-iching',
    'iching-paipan',
    '六爻固定样例',
    { method: 'manual', yao: '688878', datetime: '2026-12-23 10:30' },
    '957eaab390965fd4eb4de39a86050c2808f6f9a05dc2a912bd7e40e897469e93',
    '本卦：比 · 变卦：屯 · 初爻动',
  ],
  [
    'quality-jingzhan',
    'jingzhan-paipan',
    '经占固定样例',
    { method: 'three', numbers: [38, 72, 19], datetime: '2026-12-23 10:30' },
    'c64fb9e5db48945b17de6c6b55759a46620107a00d8c3a354268f6aa63383127',
    '本卦：比 · 变卦：屯 · 初爻动',
  ],
  [
    'quality-liuren',
    'liuren-paipan',
    '大六壬固定样例',
    {
      solarDate: '2026-12-23',
      hour: 10,
      minute: 30,
      method: 'time',
      timeMode: 'custom',
    },
    '102e573f9c8e4a66bb404ef5cc85e6c006b4366a729f23593bd7fba8b9fee9f1',
    '初传：卯',
  ],
  [
    'quality-meihua',
    'meihua-paipan',
    '梅花易数固定样例',
    { method: 'time', datetime: '2026-12-23 10:30' },
    'c675a12dda88909ae44d2fd6ab4bab99115974c1efb20ce258df1555ae810b67',
    '动爻：三爻',
  ],
  [
    'quality-qimen',
    'qimen-paipan',
    '奇门遁甲固定样例',
    { solarDate: '2026-12-23', hour: 10, minute: 30, panType: '转盘' },
    '17026da7674e5ab53622d0691c298b7b7a8e3edf41bbab97671082b73820d5f8',
    '值符：震宫 · 值使：离宫',
  ],
  [
    'quality-ziwei',
    'ziwei-paipan',
    '紫微斗数固定样例',
    { solarDate: '1990-05-15', hour: 10, minute: 30, gender: '男' },
    '592272cce3b1b68291029ab74c48ede712e022d07fdbb56ed59310d11c1ece59',
    '身宫：戌',
  ],
] as const;

export const qualityReviewsMigration: DatabaseMigration = {
  id: '0126_quality_reviews',
  description:
    'Seven fixed chart samples with engine receipts and explicit manual review status',
  async up(db) {
    await db.query(`
CREATE TABLE reading_quality_samples(
 id text PRIMARY KEY,skill text NOT NULL,fixture jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE reading_quality_reviews(
 sample_id text PRIMARY KEY REFERENCES reading_quality_samples(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','needs_fix','not_reviewed')),
 reviewer text,notes text NOT NULL DEFAULT '',fact_error boolean,repeat_question boolean,
 reviewed_at timestamptz
);
`);
    for (const [id, skill, label, input, receipt, facts] of samples)
      await db.query(
        `INSERT INTO reading_quality_samples(id,skill,fixture,created_at)
         VALUES($1,$2,$3::jsonb,TIMESTAMPTZ '2026-01-01 00:00:00+00')`,
        [
          id,
          skill,
          JSON.stringify({
            label,
            manual: true,
            engine: 'v2-20261227',
            input,
            receipt,
            facts,
          }),
        ],
      );
    await db.query(
      'INSERT INTO reading_quality_reviews(sample_id) SELECT id FROM reading_quality_samples',
    );
  },
};

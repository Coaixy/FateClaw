import type {
  SiteSkillDto,
  SiteSkillSummaryDto,
} from '@fateclaw/contracts/skills';
import { getDbPool } from '#infrastructure/db-pool';

const pool = {
  query(sql: string, params?: unknown[]) {
    return getDbPool().query(sql, params);
  },
};

const ADMIN_GLOBAL_STATS_CACHE_TTL_MS = 30_000;

let adminGlobalStatsCache:
  | {
      key: string;
      expiresAt: number;
      value: AdminGlobalStats;
    }
  | undefined;

export interface AdminGlobalStats {
  total_users: number;
  total_recharge_orders: number;
  paid_recharge_orders: number;
  pending_recharge_orders: number;
  failed_recharge_orders: number;
  paid_recharge_users: number;
  total_recharge_coins: number;
  today_recharge_coins: number;
  active_holds: number;
  pending_charges: number;
  total_purchased_coins: number;
  total_bonus_coins: number;
  total_reserved_coins: number;
  total_available_coins: number;
  negative_balance_users: number;
  total_messages: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_tokens: number;
  today_messages: number;
  today_input_tokens: number;
  today_output_tokens: number;
  today_total_tokens: number;
  recent_signups_7d: number;
  usage_series: {
    date: string;
    messages: number;
    tokens: number;
    active_users: number;
  }[];
  recent_activity: {
    start: string;
    finish: string;
    requests: number;
    tokens: number;
    active_users: number;
  }[];
  recharge_period: AdminRechargePeriodStats;
}

export type AdminRechargeStatsRange =
  'today' | '7d' | '30d' | 'month' | 'custom' | 'all';

export interface AdminRechargePeriodStats {
  range: AdminRechargeStatsRange;
  label: string;
  start_date: string | null;
  end_date: string | null;
  paid_orders: number;
  paid_users: number;
  total_recharge_coins: number;
}

export interface AdminMessageRow {
  id: string;
  user_id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  session_id: string | null;
  session_title: string | null;
  deleted_at: string | null;
  session_deleted_at: string | null;
}

export async function getMessagesForAdmin(opts: {
  userId?: string;
  sessionId?: string;
  limit?: number;
  offset?: number;
}): Promise<{ messages: AdminMessageRow[]; total: number }> {
  const limit = Math.min(opts.limit ?? 50, 200);
  const offset = opts.offset ?? 0;

  let whereClause = 'WHERE 1=1';
  const params: unknown[] = [];
  let paramIdx = 1;

  if (opts.userId) {
    whereClause += ` AND m.user_id=$${paramIdx++}`;
    params.push(opts.userId);
  }
  if (opts.sessionId) {
    whereClause += ` AND m.session_id = $${paramIdx++}`;
    params.push(opts.sessionId);
  }

  const countQuery = `SELECT COUNT(*) as cnt FROM messages m ${whereClause}`;
  const { rows: countRows } = await pool.query(countQuery, params);
  const total = Number((countRows[0] as { cnt: string }).cnt);

  const dataQuery = `SELECT m.id,m.user_id,m.role,m.content,m.timestamp,
      m.session_id, s.title AS session_title, m.deleted_at, s.deleted_at AS session_deleted_at
    FROM messages m
    LEFT JOIN chat_sessions s ON s.id = m.session_id
    ${whereClause}
    ORDER BY (m.deleted_at IS NOT NULL) ASC, m.timestamp DESC LIMIT $${paramIdx++} OFFSET $${paramIdx}`;
  const { rows } = await pool.query(dataQuery, [...params, limit, offset]);

  return { messages: rows as AdminMessageRow[], total };
}

export interface AdminChatSessionRow {
  id: string;
  owner_user_id: string | null;
  owner_phone: string | null;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
  last_message_at: string | null;
  last_message_preview: string | null;
  deleted_at: string | null;
}

export async function getChatSessionsForAdmin(opts: {
  userId?: string;
  limit?: number;
  offset?: number;
}): Promise<{ sessions: AdminChatSessionRow[]; total: number }> {
  const limit = Math.min(opts.limit ?? 100, 200);
  const offset = opts.offset ?? 0;

  let whereClause = 'WHERE 1=1';
  const params: unknown[] = [];
  let paramIdx = 1;

  if (opts.userId) {
    whereClause += ` AND s.user_id=$${paramIdx++}`;
    params.push(opts.userId);
  }
  const countQuery = `SELECT COUNT(*) AS cnt
    FROM chat_sessions s
    ${whereClause}`;
  const { rows: countRows } = await pool.query(countQuery, params);
  const total = Number((countRows[0] as { cnt: string }).cnt);

  const dataQuery = `WITH page_sessions AS (
      SELECT s.id
      FROM chat_sessions s
      ${whereClause}
      ORDER BY (s.deleted_at IS NOT NULL) ASC, s.updated_at DESC
      LIMIT $${paramIdx++} OFFSET $${paramIdx}
    )
    SELECT s.id,
      s.user_id AS owner_user_id,
      u.phone AS owner_phone,
      s.title,
      s.created_at,
      s.updated_at,
      s.deleted_at,
      COALESCE(mc.message_count, 0)::int AS message_count,
      lm.last_message_at,
      lm.last_message_preview
    FROM page_sessions page
    JOIN chat_sessions s ON s.id = page.id
    LEFT JOIN users u ON u.id = s.user_id
    LEFT JOIN LATERAL (
      SELECT COUNT(*) AS message_count
      FROM messages m
      WHERE m.session_id = s.id
        AND m.deleted_at IS NULL
    ) mc ON true
    LEFT JOIN LATERAL (
      SELECT m.timestamp AS last_message_at,
        LEFT(m.content, 160) AS last_message_preview
      FROM messages m
      WHERE m.session_id = s.id
        AND m.deleted_at IS NULL
      ORDER BY m.timestamp DESC
      LIMIT 1
    ) lm ON true
    ORDER BY (s.deleted_at IS NOT NULL) ASC, s.updated_at DESC`;
  const { rows } = await pool.query(dataQuery, [...params, limit, offset]);

  return { sessions: rows as AdminChatSessionRow[], total };
}

const ADMIN_SKILL_COLUMNS = `s.released_revision_id,s.trashed_at,s.id,r.skill_name,r.description,
 LEFT(coalesce(nullif(s.scope,''),published.description,r.description),350) AS catalogue_description,
 r.checksum,r.content_length,r.id AS current_revision_id,r.created_at AS revision_created_at,r.format_version,
 (SELECT count(*)::int FROM skill_revisions h WHERE h.skill_id=s.id) AS revision_count,
 jsonb_array_length(r.files) AS file_count,s.created_at,s.updated_at`;
const ADMIN_SKILL_FROM = `FROM site_skills s JOIN skill_revisions r ON r.skill_id=s.id AND r.id=s.current_revision_id
 LEFT JOIN skill_revisions published ON published.id=s.released_revision_id`;
export async function listSiteSkills(
  opts: { trashed?: boolean } = {},
): Promise<SiteSkillSummaryDto[]> {
  const { rows } =
    await pool.query(`SELECT ${ADMIN_SKILL_COLUMNS} ${ADMIN_SKILL_FROM}
  WHERE s.trashed_at IS ${opts.trashed ? 'NOT NULL' : 'NULL'} ORDER BY s.trashed_at DESC,s.updated_at DESC,s.id`);
  return rows;
}

export async function getSiteSkill(
  id: string,
): Promise<SiteSkillDto | undefined> {
  const { rows } = await pool.query(
    `SELECT ${ADMIN_SKILL_COLUMNS}, COALESCE(r.files, '[]'::jsonb) AS files,
       COALESCE((
         SELECT jsonb_agg(to_jsonb(history_row) ORDER BY history_row.created_at DESC, history_row.id DESC)
         FROM (
           SELECT history.id, history.created_at, history.format_version, history.checksum,
             jsonb_array_length(history.files) AS file_count, history.content_length
           FROM skill_revisions history WHERE history.skill_id = s.id
           ORDER BY history.created_at DESC, history.id DESC LIMIT 20
         ) history_row
       ), '[]'::jsonb) AS revisions
     ${ADMIN_SKILL_FROM}
     WHERE s.id = $1 AND s.trashed_at IS NULL`,
    [id],
  );
  return rows[0] as SiteSkillDto | undefined;
}

function dateOnlyFromOffset(baseDate: Date, offsetDays: number): string {
  const date = new Date(
    Date.UTC(
      baseDate.getUTCFullYear(),
      baseDate.getUTCMonth(),
      baseDate.getUTCDate() + offsetDays,
    ),
  );
  return date.toISOString().slice(0, 10);
}

function firstDateOfCurrentMonth(baseDate: Date): string {
  return new Date(
    Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth(), 1),
  )
    .toISOString()
    .slice(0, 10);
}

function resolveAdminRechargePeriod(opts: {
  range?: AdminRechargeStatsRange;
  startDate?: string;
  endDate?: string;
}): {
  range: AdminRechargeStatsRange;
  label: string;
  startDate: string | null;
  endDate: string | null;
  endExclusiveDate: string | null;
} {
  const now = new Date();
  const today = dateOnlyFromOffset(now, 0);

  if (opts.startDate && opts.endDate) {
    return {
      range: 'custom',
      label: `${opts.startDate} 至 ${opts.endDate}`,
      startDate: opts.startDate,
      endDate: opts.endDate,
      endExclusiveDate: dateOnlyFromOffset(
        new Date(`${opts.endDate}T00:00:00.000Z`),
        1,
      ),
    };
  }

  const selectedRange = opts.range ?? 'all';

  if (selectedRange === 'today') {
    return {
      range: selectedRange,
      label: '今日',
      startDate: today,
      endDate: today,
      endExclusiveDate: dateOnlyFromOffset(now, 1),
    };
  }

  if (selectedRange === '7d') {
    const startDate = dateOnlyFromOffset(now, -6);
    return {
      range: selectedRange,
      label: '近 7 天',
      startDate,
      endDate: today,
      endExclusiveDate: dateOnlyFromOffset(now, 1),
    };
  }

  if (selectedRange === '30d') {
    const startDate = dateOnlyFromOffset(now, -29);
    return {
      range: selectedRange,
      label: '近 30 天',
      startDate,
      endDate: today,
      endExclusiveDate: dateOnlyFromOffset(now, 1),
    };
  }

  if (selectedRange === 'month') {
    return {
      range: selectedRange,
      label: '本月',
      startDate: firstDateOfCurrentMonth(now),
      endDate: today,
      endExclusiveDate: dateOnlyFromOffset(now, 1),
    };
  }

  return {
    range: 'all',
    label: '累计',
    startDate: null,
    endDate: null,
    endExclusiveDate: null,
  };
}

export async function getAdminGlobalStats(
  opts: {
    rechargeRange?: AdminRechargeStatsRange;
    rechargeStartDate?: string;
    rechargeEndDate?: string;
  } = {},
): Promise<AdminGlobalStats> {
  const today = new Date().toISOString().slice(0, 10);
  const sevenDaysAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  const rechargePeriod = resolveAdminRechargePeriod({
    range: opts.rechargeRange,
    startDate: opts.rechargeStartDate,
    endDate: opts.rechargeEndDate,
  });
  const cacheKey = JSON.stringify({
    today,
    rechargeRange: rechargePeriod.range,
    rechargeStartDate: rechargePeriod.startDate,
    rechargeEndDate: rechargePeriod.endDate,
  });
  if (
    adminGlobalStatsCache?.key === cacheKey &&
    adminGlobalStatsCache.expiresAt > Date.now()
  ) {
    return adminGlobalStatsCache.value;
  }
  const rechargeStatsParams = [
    today,
    rechargePeriod.startDate,
    rechargePeriod.endExclusiveDate,
  ];

  const [
    userCount,
    totalUsage,
    todayUsage,
    recentSignups,
    rechargeStats,
    balanceStats,
    chargeStats,
    usageSeries,
    recentActivity,
  ] = await Promise.all([
    pool.query('SELECT COUNT(*) as cnt FROM users'),
    pool.query(
      `SELECT COALESCE(SUM(msg_count), 0) as msgs, COALESCE(SUM(input_tokens), 0) as inp, COALESCE(SUM(output_tokens), 0) as outp, COALESCE(SUM(total_tokens), 0) as total FROM daily_usage`,
    ),
    pool.query(
      `SELECT COALESCE(SUM(msg_count), 0) as msgs, COALESCE(SUM(input_tokens), 0) as inp, COALESCE(SUM(output_tokens), 0) as outp, COALESCE(SUM(total_tokens), 0) as total FROM daily_usage WHERE date = $1`,
      [today],
    ),
    pool.query(`SELECT COUNT(*) as cnt FROM users WHERE created_at >= $1`, [
      sevenDaysAgo,
    ]),
    pool.query(
      `SELECT
         COUNT(*)::int AS total_orders,
         COUNT(*) FILTER (WHERE status = 'paid')::int AS paid_orders,
         COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_orders,
         COUNT(*) FILTER (WHERE status = 'failed')::int AS failed_orders,
         COUNT(DISTINCT wallet_id) FILTER (WHERE status = 'paid')::int AS paid_users,
         COALESCE(SUM(amount_coins) FILTER (WHERE status = 'paid'), 0)::float8
           AS total_coins,
         COALESCE(SUM(amount_coins) FILTER (
           WHERE status = 'paid'
             AND paid_at >= $1::date
             AND paid_at < ($1::date + INTERVAL '1 day')
         ), 0)::float8 AS today_coins,
         COUNT(*) FILTER (
           WHERE status = 'paid'
             AND ($2::date IS NULL OR paid_at >= $2::date)
             AND ($3::date IS NULL OR paid_at < $3::date)
         )::int AS period_paid_orders,
         COUNT(DISTINCT wallet_id) FILTER (
           WHERE status = 'paid'
             AND ($2::date IS NULL OR paid_at >= $2::date)
             AND ($3::date IS NULL OR paid_at < $3::date)
         )::int AS period_paid_users,
         COALESCE(SUM(amount_coins) FILTER (
           WHERE status = 'paid'
             AND ($2::date IS NULL OR paid_at >= $2::date)
             AND ($3::date IS NULL OR paid_at < $3::date)
         ), 0)::float8 AS period_coins
       FROM recharge_orders`,
      rechargeStatsParams,
    ),
    pool.query(
      `SELECT
         COALESCE(SUM(purchased_coins), 0)::float8 AS purchased,
         COALESCE(SUM(bonus_coins), 0)::float8 AS bonus,
         COALESCE(SUM(reserved_coins), 0)::float8 AS reserved,
         COALESCE(SUM(GREATEST(0, purchased_coins + bonus_coins - reserved_coins)), 0)::float8 AS available,
         COUNT(*) FILTER (
           WHERE purchased_coins + bonus_coins - reserved_coins < 0
         )::int AS negative_users
       FROM wallet_balances`,
    ),
    pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE held>0)::int AS held,
         COUNT(*) FILTER (WHERE charge_state = 'pending')::int AS pending
       FROM turn_charges`,
    ),
    pool.query(
      `WITH days AS (
         SELECT to_char($1::date - n, 'YYYY-MM-DD') AS date FROM generate_series(0,29) AS n
       )
       SELECT d.date, COALESCE(SUM(u.msg_count),0)::float8 AS messages,
          COALESCE(SUM(u.total_tokens),0)::float8 AS tokens,
          COUNT(DISTINCT u.user_id) FILTER (WHERE u.msg_count>0)::int AS active_users
       FROM days d LEFT JOIN daily_usage u ON u.date=d.date GROUP BY d.date ORDER BY d.date`,
      [today],
    ),
    pool.query(
      `WITH recent AS (
         SELECT date_bin(interval '5 minutes',created_at,timestamptz 'epoch') AS bucket,
                count(*)::int AS requests, count(distinct user_id)::int AS active_users,
                SUM(CASE WHEN jsonb_typeof(usage->'totalTokens')='number'
                         THEN (usage->>'totalTokens')::float8 ELSE 0 END) AS tokens
         FROM turn_logs
         WHERE created_at >= now()-interval '2 hours' AND created_at < now()
         GROUP BY 1
       )
       SELECT greatest(t, now()-interval '2 hours') AS start,
              least(t + interval '5 minutes', now()) AS finish,
              COALESCE(requests,0) AS requests, COALESCE(tokens,0) AS tokens,
              COALESCE(active_users,0) AS active_users
       FROM generate_series(
         date_bin(interval '5 minutes', now()-interval '2 hours', timestamptz 'epoch'),
         now()-interval '1 microsecond', interval '5 minutes'
       ) AS t
       LEFT JOIN recent ON bucket=t ORDER BY t`,
    ),
  ]);

  const tu = totalUsage.rows[0] as {
    msgs: string;
    inp: string;
    outp: string;
    total: string;
  };
  const td = todayUsage.rows[0] as {
    msgs: string;
    inp: string;
    outp: string;
    total: string;
  };
  const rs = rechargeStats.rows[0] as {
    total_orders: number;
    paid_orders: number;
    pending_orders: number;
    failed_orders: number;
    paid_users: number;
    total_coins: number;
    today_coins: number;
    period_paid_orders: number;
    period_paid_users: number;
    period_coins: number;
  };
  const bs = balanceStats.rows[0] as {
    purchased: number;
    bonus: number;
    reserved: number;
    available: number;
    negative_users: number;
  };
  const brs = chargeStats.rows[0] as {
    held: number;
    pending: number;
  };

  const stats: AdminGlobalStats = {
    usage_series: usageSeries.rows as AdminGlobalStats['usage_series'],
    recent_activity: recentActivity.rows as AdminGlobalStats['recent_activity'],
    total_users: Number((userCount.rows[0] as { cnt: string }).cnt),
    total_recharge_orders: Number(rs.total_orders),
    paid_recharge_orders: Number(rs.paid_orders),
    pending_recharge_orders: Number(rs.pending_orders),
    failed_recharge_orders: Number(rs.failed_orders),
    paid_recharge_users: Number(rs.paid_users),
    total_recharge_coins: Number(rs.total_coins),
    today_recharge_coins: Number(rs.today_coins),
    active_holds: Number(brs.held),
    pending_charges: Number(brs.pending),
    total_purchased_coins: Number(bs.purchased),
    total_bonus_coins: Number(bs.bonus),
    total_reserved_coins: Number(bs.reserved),
    total_available_coins: Number(bs.available),
    negative_balance_users: Number(bs.negative_users),
    recharge_period: {
      range: rechargePeriod.range,
      label: rechargePeriod.label,
      start_date: rechargePeriod.startDate,
      end_date: rechargePeriod.endDate,
      paid_orders: Number(rs.period_paid_orders),
      paid_users: Number(rs.period_paid_users),
      total_recharge_coins: Number(rs.period_coins),
    },
    total_messages: Number(tu.msgs),
    total_input_tokens: Number(tu.inp),
    total_output_tokens: Number(tu.outp),
    total_tokens: Number(tu.total),
    today_messages: Number(td.msgs),
    today_input_tokens: Number(td.inp),
    today_output_tokens: Number(td.outp),
    today_total_tokens: Number(td.total),
    recent_signups_7d: Number((recentSignups.rows[0] as { cnt: string }).cnt),
  };
  adminGlobalStatsCache = {
    key: cacheKey,
    expiresAt: Date.now() + ADMIN_GLOBAL_STATS_CACHE_TTL_MS,
    value: stats,
  };
  return stats;
}

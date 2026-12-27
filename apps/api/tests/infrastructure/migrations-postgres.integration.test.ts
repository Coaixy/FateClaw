import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MIGRATIONS } from '#infrastructure/migrations/manifest';
import { runDatabaseMigrations } from '#infrastructure/migrations/runner';
import { getAnnouncementPolls } from '#infrastructure/repositories/announcements-repository';
import { memoryContentHash } from '#modules/memory/domain';

const connectionString = process.env.FATECLAW_TEST_MIGRATIONS_DATABASE_URL;

describe.skipIf(!connectionString)(
  'database migrations PostgreSQL integration',
  () => {
    let admin: pg.Pool;

    beforeAll(() => {
      admin = new pg.Pool({ connectionString, connectionTimeoutMillis: 5000 });
    });

    afterAll(async () => {
      await admin.end();
    });

    async function withDatabase(
      work: (client: pg.PoolClient, pool: pg.Pool) => Promise<void>,
      cloneRestoredSnapshot = false,
    ) {
      const name = `fateclaw_migrations_test_${randomUUID().replaceAll('-', '')}`;
      const template = cloneRestoredSnapshot ? ' TEMPLATE postgres' : '';
      await admin.query(`CREATE DATABASE "${name}"${template}`);
      const url = new URL(connectionString!);
      url.pathname = `/${name}`;
      const pool = new pg.Pool({
        connectionString: url.toString(),
        connectionTimeoutMillis: 5000,
        query_timeout: 125000,
        statement_timeout: 30000,
      });
      let client: pg.PoolClient | undefined;
      try {
        client = await pool.connect();
        await work(client, pool);
      } finally {
        client?.release();
        await pool.end();
        await admin.query(`DROP DATABASE "${name}"`);
      }
    }

    async function replayHistory(client: pg.PoolClient, throughId?: string) {
      await client.query(`CREATE TABLE schema_migrations (
      id TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
      for (const migration of MIGRATIONS) {
        if (throughId && migration.id > throughId) break;
        await client.query('BEGIN');
        try {
          await migration.up(client);
          await client.query(
            'INSERT INTO schema_migrations (id, description) VALUES ($1, $2)',
            [migration.id, migration.description],
          );
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      }
    }

    async function readSchema(client: pg.PoolClient) {
      const columns = await client.query(`
      SELECT c.relname, c.relkind, a.attnum, a.attname,
        format_type(a.atttypid, a.atttypmod) AS type,
        a.attnotnull, pg_get_expr(d.adbin, d.adrelid) AS default_value,
        col_description(c.oid, a.attnum) AS comment
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid
      LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
        AND c.relname <> 'schema_migrations' AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY c.relname, a.attnum
    `);
      const constraints = await client.query(`
      SELECT c.relname, t.conname, t.contype,
        pg_get_constraintdef(t.oid, true) AS definition
      FROM pg_constraint t
      JOIN pg_class c ON c.oid = t.conrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname <> 'schema_migrations'
      ORDER BY c.relname, t.conname
    `);
      const indexes = await client.query(`
      SELECT tablename, indexname, indexdef FROM pg_indexes
      WHERE schemaname = 'public' AND tablename <> 'schema_migrations'
      ORDER BY tablename, indexname
    `);
      const comments = await client.query(`
      SELECT c.relname, obj_description(c.oid, 'pg_class') AS comment
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
        AND c.relname <> 'schema_migrations' ORDER BY c.relname
    `);
      const extensions = await client.query(
        'SELECT extname, extversion FROM pg_extension ORDER BY extname',
      );
      const triggers =
        await client.query(`SELECT t.tgname,pg_get_triggerdef(t.oid) definition,pg_get_functiondef(t.tgfoid) body
        FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
        WHERE c.relnamespace='public'::regnamespace AND NOT t.tgisinternal ORDER BY c.relname,t.tgname`);
      return {
        triggers: triggers.rows,
        columns: columns.rows,
        constraints: constraints.rows,
        indexes: indexes.rows,
        comments: comments.rows,
        extensions: extensions.rows,
      };
    }

    async function readSeedFingerprints(client: pg.PoolClient) {
      const { rows } = await client.query<{ tablename: string }>(`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> 'schema_migrations'
      ORDER BY tablename
    `);
      const fingerprints: Record<string, string> = {};
      for (const { tablename } of rows) {
        const table = `public."${tablename.replaceAll('"', '""')}"`;
        const result = await client.query<{ fingerprint: string }>(`
        SELECT md5(COALESCE(jsonb_agg(CASE WHEN to_jsonb(t)->'closed_account_id'='null'::jsonb
          THEN to_jsonb(t)-'closed_account_id' ELSE to_jsonb(t)-'session_sequence' END ORDER BY (to_jsonb(t)-'session_sequence'-'closed_account_id')::text)::text, '[]')) AS fingerprint
        FROM ${table} t
      `);
        fingerprints[tablename] = result.rows[0].fingerprint;
      }
      return fingerprints;
    }

    it('converges a fresh baseline and the historical chain to the same schema and default seeds', async () => {
      await withDatabase(async (legacy) => {
        await replayHistory(legacy);
        const expectedSchema = await readSchema(legacy);
        const expectedSeeds = await readSeedFingerprints(legacy);
        expect(expectedSeeds).not.toHaveProperty(
          'public_financial_ledger_entries',
        );
        expect(expectedSeeds).not.toHaveProperty('announcements');
        expect(expectedSeeds).not.toHaveProperty('redemption_codes');
        await withDatabase(async (fresh) => {
          await runDatabaseMigrations(fresh);
          expect(await readSchema(fresh)).toEqual(expectedSchema);
          expect(await readSeedFingerprints(fresh)).toEqual(expectedSeeds);
          const { rows } = await fresh.query(
            'SELECT id FROM schema_migrations ORDER BY id',
          );
          expect(rows.map((row) => row.id)).toEqual(
            MIGRATIONS.map((migration) => migration.id),
          );
        });
      });
    }, 30000);

    if (process.env.FATECLAW_TEST_V2_RESTORED === '1') {
      it('migrates the restored local snapshot twice without losing business records', async () => {
        await withDatabase(async (client) => {
          const totals = async () =>
            (
              await client.query(`
            SELECT (SELECT count(*) FROM users) AS users,
              (SELECT sum(purchased_coins) FROM users) AS balance,
              (SELECT count(*) FROM wallet_transactions) AS transactions,
              (SELECT count(*) FROM chat_sessions) AS sessions,
              (SELECT count(*) FROM messages) AS messages,
              (SELECT count(*) FROM direct_paipan_commits) AS charts,
              (SELECT count(*) FROM skill_content_revisions) AS revisions
          `)
            ).rows[0];
          const before = await totals();
          await runDatabaseMigrations(client);
          expect(await totals()).toEqual(before);
          const upgraded = await readSeedFingerprints(client);
          await runDatabaseMigrations(client);
          expect(await readSeedFingerprints(client)).toEqual(upgraded);
          const { rows } = await client.query(
            'SELECT id FROM schema_migrations ORDER BY id',
          );
          expect(rows.map((row) => row.id)).toEqual(
            MIGRATIONS.map((m) => m.id),
          );
        }, true);
      }, 60_000);
    }

    it('upgrades populated V1 data to V2 once without publishing skills or enrolling owners in memory', async () => {
      await withDatabase(async (client) => {
        const boundary = '0104_failed_model_charge';
        await replayHistory(client, boundary);
        await client.query(`
          INSERT INTO users(id,created_at,soul_content,purchased_coins)
            VALUES ('reader',now(),'keep-persona',123.45),('author',now(),'',0);
          INSERT INTO user_memberships(user_id,plan_key,status,current_period_start,current_period_end)
            VALUES ('reader','membership','active',now(),now()+interval '1 month');
          INSERT INTO wallet_transactions(id,user_id,kind,amount_coins)
            VALUES ('entry','reader','recharge',123.45);
          INSERT INTO chat_sessions(id,user_id,account_id,title,model_pool_key)
            VALUES ('chart','reader','web:reader','旧盘','benefit');
          INSERT INTO messages(id,account_id,user_id,session_id,sender,sender_name,content,"timestamp",metadata)
            VALUES ('question','web:reader','reader','chart','user','用户','起卦',now(),'{}'),
                   ('answer','web:reader','reader','chart','assistant','守义','原盘',now(),'{"chart":"saved"}');
          INSERT INTO direct_paipan_commits(preview_id,user_id,session_id,request_message_id,result_message_id)
            VALUES (gen_random_uuid(),'reader','chart','question','answer');
          INSERT INTO user_custom_skills(id,user_id,skill_name,dir_name,visibility,enabled)
            VALUES ('custom','author','旧技能','custom','shared',true);
          INSERT INTO skill_content_revisions(id,skill_id,format_version,checksum,files,content_length)
            VALUES ('rev','custom',1,repeat('a',64),'[{"path":"SKILL.md","content":"original"}]',8);
          UPDATE user_custom_skills SET current_revision_id='rev' WHERE id='custom';
          INSERT INTO user_skill_subscriptions(id,subscriber_id,skill_id)
            VALUES ('sub','reader','custom');
        `);
        const before = await readSeedFingerprints(client);
        const chart = async () =>
          (
            await client.query(`
            SELECT s.id,s.title,s.user_id,s.model_pool_key,c.preview_id,c.request_message_id,c.result_message_id
            FROM chat_sessions s JOIN direct_paipan_commits c ON c.session_id=s.id
          `)
          ).rows;
        const original = await chart();
        expect(original).toHaveLength(1);
        await runDatabaseMigrations(client);
        const upgraded = await readSeedFingerprints(client);
        for (const table of [
          'users',
          'user_memberships',
          'wallet_transactions',
          'messages',
          'user_custom_skills',
          'skill_content_revisions',
          'user_skill_subscriptions',
        ]) {
          expect(upgraded[table], table).toEqual(before[table]);
        }
        expect(await chart()).toEqual(original);
        expect(
          (
            await client.query(
              'SELECT session_sequence::int pos FROM messages WHERE session_id IS NOT NULL ORDER BY timestamp,id',
            )
          ).rows,
        ).toEqual([{ pos: 1 }, { pos: 2 }]);
        expect(
          (await client.query('SELECT appended FROM direct_paipan_commits'))
            .rows,
        ).toEqual([{ appended: false }]);
        expect(
          (await client.query('SELECT skill_id FROM platform_skill_releases'))
            .rows,
        ).toEqual([]);
        expect(
          (
            await client.query(
              'SELECT owner_user_id FROM memory_scopes WHERE NOT learning_enabled AND NOT recall_enabled ORDER BY owner_user_id',
            )
          ).rows,
        ).toEqual([{ owner_user_id: 'author' }, { owner_user_id: 'reader' }]);
        const ledger = async () =>
          (
            await client.query(
              'SELECT id,applied_at FROM schema_migrations WHERE id > $1 ORDER BY id',
              [boundary],
            )
          ).rows;
        const applied = await ledger();
        expect(applied.map((row) => row.id)).toEqual(
          MIGRATIONS.filter(({ id }) => id > boundary).map(({ id }) => id),
        );
        await runDatabaseMigrations(client);
        expect(await ledger()).toEqual(applied);
        expect(await readSeedFingerprints(client)).toEqual(upgraded);
      });
    }, 30000);

    it('preserves existing single-choice poll selections and revisions through the multi-choice upgrade', async () => {
      await withDatabase(async (client) => {
        await replayHistory(client, '0100_announcement_polls');
        const id = randomUUID();
        const optionIds = [randomUUID(), randomUUID()];
        await client.query(
          "INSERT INTO users(id,phone,created_at) VALUES ('poll-upgrade-user','13000000001',now())",
        );
        await client.query(
          `INSERT INTO popup_announcements(id,title,body_markdown,status,published_at,revision)
          VALUES ($1,'Existing poll','Existing body','published','2026-10-31T00:00:00Z',7)`,
          [id],
        );
        await client.query(
          "INSERT INTO announcement_polls(announcement_id,question) VALUES ($1,'Existing question')",
          [id],
        );
        await client.query(
          `INSERT INTO announcement_poll_options(announcement_id,id,label,position)
          VALUES ($1,$2,'A',0),($1,$3,'B',1)`,
          [id, ...optionIds],
        );
        await client.query(
          `INSERT INTO announcement_poll_votes(announcement_id,user_id,option_id)
          VALUES ($1,'poll-upgrade-user',$2)`,
          [id, optionIds[1]],
        );
        const before = (
          await client.query(
            'SELECT * FROM popup_announcements WHERE id = $1',
            [id],
          )
        ).rows[0];
        await runDatabaseMigrations(client);
        expect(
          (await getAnnouncementPolls([id], 'poll-upgrade-user', client)).get(
            id,
          ),
        ).toMatchObject({
          allow_multiple: false,
          total_votes: 1,
          selected_option_ids: [optionIds[1]],
          options: [
            { id: optionIds[0], vote_count: 0 },
            { id: optionIds[1], vote_count: 1 },
          ],
        });
        await runDatabaseMigrations(client);
        expect(
          (
            await client.query(
              'SELECT * FROM popup_announcements WHERE id = $1',
              [id],
            )
          ).rows[0],
        ).toEqual(before);
        expect(
          (
            await client.query(
              'SELECT count(*)::integer AS total FROM announcement_poll_votes WHERE announcement_id = $1',
              [id],
            )
          ).rows[0].total,
        ).toBe(1);
      });
    });

    it('upgrades existing memory tags and resolves active single-value conflicts without rewriting statements', async () => {
      await withDatabase(async (client) => {
        await replayHistory(client, '0105_cross_conversation_memory');
        await client.query(
          "INSERT INTO users(id,created_at,soul_content) VALUES('memory-upgrade',clock_timestamp(),'keep-persona')",
        );
        const scopeId = (
          await client.query(
            "INSERT INTO memory_scopes(owner_user_id,actor_key,audience_key) VALUES('memory-upgrade','user:memory-upgrade','owner:memory-upgrade') RETURNING id",
          )
        ).rows[0].id;
        await client.query(
          "INSERT INTO memory_entities(id,owner_user_id,scope_id,kind,name) VALUES('self:memory-upgrade','memory-upgrade',$1,'self','Synthetic owner')",
          [scopeId],
        );
        const entries = [
          {
            id: 'manual-date',
            content: '我出生于1991年。',
            key: null,
            origin: 'manual',
            at: '2026-01-01T00:00:00Z',
          },
          {
            id: 'automatic-date',
            content: '我出生于1990年。',
            key: 'birth_date',
            origin: 'automatic',
            at: '2026-02-01T00:00:00Z',
          },
          {
            id: 'manual-profession',
            content: '我是一名外科医生。',
            key: null,
            origin: 'manual',
            at: '2026-01-01T00:00:00Z',
          },
        ];
        for (const entry of entries) {
          await client.query(
            `INSERT INTO memory_items(id,family_id,owner_user_id,scope_id,subject_id,kind,assertion_type,content,content_hash,fact_key,origin,epoch,observed_at)
            VALUES($1,$1,'memory-upgrade',$2,'self:memory-upgrade','fact','stated',$3,$4,$5,$6,1,$7)`,
            [
              entry.id,
              scopeId,
              entry.content,
              memoryContentHash('fact', entry.content, entry.key),
              entry.key,
              entry.origin,
              entry.at,
            ],
          );
          await client.query(
            `INSERT INTO memory_index_entries(owner_user_id,scope_id,subject_id,object_kind,object_id,object_revision,chunk_start,chunk_end,search_text)
            VALUES('memory-upgrade',$1,'self:memory-upgrade','item',$2,1,0,$3,$4)`,
            [scopeId, entry.id, entry.content.length, entry.content],
          );
        }
        await runDatabaseMigrations(client);
        const rows = (
          await client.query(
            'SELECT id,content,status,fact_key,content_hash,search_terms FROM memory_items ORDER BY id',
          )
        ).rows;
        expect(rows.find((row) => row.id === 'manual-date')).toMatchObject({
          content: '我出生于1991年。',
          status: 'active',
          fact_key: 'birth_date',
          content_hash: memoryContentHash(
            'fact',
            '我出生于1991年。',
            'birth_date',
          ),
        });
        expect(rows.find((row) => row.id === 'automatic-date')).toMatchObject({
          content: '我出生于1990年。',
          status: 'disputed',
        });
        expect(
          rows.find((row) => row.id === 'manual-profession'),
        ).toMatchObject({
          fact_key: 'occupation',
          search_terms: expect.arrayContaining(['职业', '工作']),
        });
        expect(
          (
            await client.query(
              "SELECT search_text FROM memory_index_entries WHERE object_id='manual-profession'",
            )
          ).rows[0].search_text,
        ).toContain('职业');
        expect(
          (
            await client.query(
              "SELECT 1 FROM memory_index_entries WHERE object_id='automatic-date'",
            )
          ).rows,
        ).toEqual([]);
        expect(
          (
            await client.query(
              "SELECT soul_content FROM users WHERE id='memory-upgrade'",
            )
          ).rows[0].soul_content,
        ).toBe('keep-persona');
      });
    }, 30_000);

    it('upgrades populated benefit records without losing attempt accounting and remains safe on repeated startup', async () => {
      await withDatabase(async (client) => {
        await replayHistory(client, '0087_benefit_model_pool');
        await client.query(`
          UPDATE official_model_pool_settings SET benefit_policy=jsonb_set(benefit_policy,'{daily_turns}','10') WHERE id='benefit';
          INSERT INTO users(id,phone,created_at) VALUES ('upgrade-user','13000000001',now());
          INSERT INTO user_model_preferences(user_id,pool_key) VALUES ('upgrade-user','official');
          INSERT INTO benefit_daily_usage(user_id,allowance_date) VALUES ('upgrade-user',CURRENT_DATE);
          INSERT INTO agent_requests(request_id,execution_id,account_id,session_id,owner_user_id,state,input,runtime,deadline_at)
            VALUES ('upgrade-request','upgrade-execution','web:upgrade-user','upgrade-session','upgrade-user','completed','{}','{}',now());
          INSERT INTO benefit_requests(request_id,user_id,allowance_date,policy,state,queue_deadline_at)
            SELECT 'upgrade-request','upgrade-user',CURRENT_DATE,benefit_policy,'consumed',now()
              FROM official_model_pool_settings WHERE id='benefit';
          INSERT INTO benefit_quota_groups(id,display_name,requests_per_minute,requests_per_day,tokens_per_minute,tokens_per_day,day_requests,day_tokens)
            VALUES ('upgrade-group','Synthetic group',10,100,10000,100000,7,100);
          UPDATE benefit_quota_groups SET cooldown_until=now()+interval '2 hours',cooldown_reason='daily_quota';
          INSERT INTO official_model_configs(id,model_key,pi_api,display_name,model_name)
            VALUES ('upgrade-node','upgrade-provider','openai-completions','Synthetic node','synthetic-model');
          INSERT INTO official_model_pool_nodes(model_config_id,pool_id,quota_group_id)
            VALUES ('upgrade-node','benefit','upgrade-group');
          INSERT INTO benefit_model_attempts(id,request_id,node_id,quota_group_id,day_start,minute_start,input_tokens,output_tokens,health_generation,state)
            VALUES ('upgrade-attempt','upgrade-request','synthetic-node','upgrade-group',now(),now(),1,1,0,'settled');
          INSERT INTO agent_requests(request_id,execution_id,account_id,session_id,owner_user_id,state,input,runtime,deadline_at)
            VALUES ('queued-request','queued-execution','web:upgrade-user','queued-session','upgrade-user','queued','{}','{"poolKey":"benefit"}',now()+interval '30 minutes');
          INSERT INTO benefit_requests(request_id,user_id,allowance_date,policy,queue_deadline_at)
            SELECT 'queued-request','upgrade-user',CURRENT_DATE,benefit_policy,now()+interval '30 seconds'
              FROM official_model_pool_settings WHERE id='benefit';
        `);
        const historicalPolicy = (
          await client.query(
            "SELECT policy FROM benefit_requests WHERE request_id='upgrade-request'",
          )
        ).rows[0].policy;
        await runDatabaseMigrations(client);
        expect(
          (
            await client.query(
              "SELECT benefit_policy FROM official_model_pool_settings WHERE id='benefit'",
            )
          ).rows[0].benefit_policy,
        ).toEqual({ daily_turns: 10, concurrency_limit: 2 });
        expect(
          (
            await client.query(
              "SELECT policy FROM benefit_requests WHERE request_id='queued-request'",
            )
          ).rows[0].policy,
        ).toEqual({ daily_turns: 10, concurrency_limit: 2 });
        expect(
          (
            await client.query(
              "SELECT policy FROM benefit_requests WHERE request_id='upgrade-request'",
            )
          ).rows[0].policy,
        ).toEqual(historicalPolicy);
        expect(
          (
            await client.query(
              "SELECT b.queue_deadline_at=a.deadline_at AS common_deadline FROM benefit_requests b JOIN agent_requests a USING(request_id) WHERE request_id='queued-request'",
            )
          ).rows[0].common_deadline,
        ).toBe(true);
        const upgraded = await readSeedFingerprints(client);
        await runDatabaseMigrations(client);
        expect(await readSeedFingerprints(client)).toEqual(upgraded);
        expect(
          (
            await client.query(
              "SELECT cooldown_reason,cooldown_until>now()+interval '1 hour' AS cooling FROM official_model_pool_nodes WHERE model_config_id='upgrade-node'",
            )
          ).rows,
        ).toEqual([{ cooldown_reason: 'quota', cooling: true }]);

        await client.query("DELETE FROM users WHERE id='upgrade-user'");
        expect(
          (
            await client.query(
              "SELECT request_id FROM benefit_model_attempts WHERE id='upgrade-attempt'",
            )
          ).rows,
        ).toEqual([{ request_id: null }]);
        expect(
          (
            await client.query(
              "SELECT input_tokens,output_tokens,state FROM benefit_model_attempts WHERE id='upgrade-attempt'",
            )
          ).rows,
        ).toEqual([
          { input_tokens: '1', output_tokens: '1', state: 'settled' },
        ]);
        expect(
          (
            await client.query(
              "SELECT 1 FROM benefit_requests WHERE user_id='upgrade-user'",
            )
          ).rowCount,
        ).toBe(0);
        expect(
          (
            await client.query(
              "SELECT 1 FROM benefit_daily_usage WHERE user_id='upgrade-user'",
            )
          ).rowCount,
        ).toBe(0);
        expect(
          (
            await client.query(
              "SELECT 1 FROM user_model_preferences WHERE user_id='upgrade-user'",
            )
          ).rowCount,
        ).toBe(0);
      });
    }, 30000);

    it.each([
      { name: 'FateClaw Clarity', expectedName: '卦师使用权' },
      {
        name: 'Synthetic custom membership',
        expectedName: 'Synthetic custom membership',
      },
    ])(
      'unifies membership identity while preserving configured values and user state: $name',
      async ({ name, expectedName }) => {
        await withDatabase(async (client) => {
          await replayHistory(client, '0080_drop_redemption_codes');
          const config = await client.query(
            `
          UPDATE membership_config SET name = $1, enabled = false,
            monthly_price_coins = 37.25, display_price_coins = 66
          RETURNING *
        `,
            [name],
          );
          await client.query(`INSERT INTO users (id, created_at, purchased_coins)
          VALUES ('synthetic-member', NOW(), 123.45),
                 ('synthetic-cancelled-member', NOW(), 0),
                 ('synthetic-expired-member', NOW(), 0),
                 ('synthetic-new-member', NOW(), 0)`);
          const memberships = await client.query(`
          INSERT INTO user_memberships
            (user_id, plan_key, status, current_period_start, current_period_end)
          VALUES
            ('synthetic-member', 'fateclaw_clarity', 'active', NOW() - INTERVAL '1 day', NOW() + INTERVAL '1 month'),
            ('synthetic-cancelled-member', 'fateclaw_plus', 'cancelled', NOW() - INTERVAL '1 month', NOW() - INTERVAL '1 day'),
            ('synthetic-expired-member', 'fateclaw_clarity', 'active', NOW() - INTERVAL '2 months', NOW() - INTERVAL '1 month')
          RETURNING *
        `);
          await client.query(`INSERT INTO wallet_transactions
          (id, user_id, kind, amount_coins, note, metadata)
          VALUES ('synthetic-membership-purchase', 'synthetic-member',
            'membership_subscription', -37.25, 'Synthetic purchase',
            '{"planKey":"fateclaw_clarity"}'::jsonb)`);
          const before = await readSeedFingerprints(client);

          await runDatabaseMigrations(client);

          expect(
            (await client.query('SELECT * FROM membership_config')).rows,
          ).toEqual([
            { ...config.rows[0], id: 'membership', name: expectedName },
          ]);
          expect(
            (
              await client.query(
                'SELECT * FROM user_memberships ORDER BY user_id',
              )
            ).rows,
          ).toEqual(
            memberships.rows
              .map((row) => ({ ...row, plan_key: 'membership' }))
              .sort((a, b) => a.user_id.localeCompare(b.user_id)),
          );
          const after = await readSeedFingerprints(client);
          expect(after.users).toBe(before.users);
          expect(after.wallet_transactions).toBe(before.wallet_transactions);

          const created = await client.query(`INSERT INTO user_memberships
          (user_id, status, current_period_start, current_period_end)
          VALUES ('synthetic-new-member', 'active', NOW(), NOW() + INTERVAL '1 month')
          RETURNING plan_key`);
          expect(created.rows).toEqual([{ plan_key: 'membership' }]);
          await expect(
            client.query(`UPDATE user_memberships SET plan_key = 'unknown'
          WHERE user_id = 'synthetic-new-member'`),
          ).rejects.toMatchObject({ code: '23514' });
          await expect(
            client.query("UPDATE membership_config SET id = 'unknown'"),
          ).rejects.toMatchObject({ code: '23514' });

          await runDatabaseMigrations(client);
          expect(
            (await client.query('SELECT * FROM membership_config')).rows[0],
          ).toEqual({
            ...config.rows[0],
            id: 'membership',
            name: expectedName,
          });
        });
      },
    );

    it('upgrades through 0075 without replaying cleanup or changing existing user data', async () => {
      await withDatabase(async (client) => {
        await replayHistory(client, '0075_add_redemption_codes');
        await client.query(`INSERT INTO users (id, created_at, purchased_coins)
        VALUES ('synthetic-preserved-user', NOW(), 123.45)`);
        await client.query(`INSERT INTO bazi_cases (id, bazi, gender)
        VALUES (1, 'synthetic fixture', 'synthetic')`);
        await client.query(`INSERT INTO public_financial_ledger_entries
        (id, entry_type, occurred_at, content, amount_yuan)
        VALUES ('synthetic-retired-entry', 'expense', '2026-10-08', 'Synthetic fixture', 1)`);
        await client.query(`INSERT INTO announcements
        (id, slug, title, summary, body_markdown, status, priority)
        VALUES ('synthetic-retired-announcement', 'synthetic-announcement',
          'Synthetic title', '', 'Synthetic body', 'published', 0)`);
        await client.query(`INSERT INTO redemption_codes (id, code, amount_coins)
        VALUES ('synthetic-retired-code', 'SYNTHETIC-RETIRED-CODE', 10)`);
        await client.query(`INSERT INTO balance_grants
        (id, user_id, source, amount_coins, remaining_coins)
        VALUES ('synthetic-preserved-grant', 'synthetic-preserved-user',
          'redemption_code', 20, 15)`);
        await client.query(`UPDATE users SET bonus_coins = 15
        WHERE id = 'synthetic-preserved-user'`);
        await client.query(`INSERT INTO wallet_transactions
        (id, user_id, kind, amount_coins, balance_source, balance_grant_id)
        VALUES ('synthetic-preserved-transaction', 'synthetic-preserved-user',
          'bonus_grant', 20, 'bonus', 'synthetic-preserved-grant')`);
        const preservedTables = [
          'users',
          'balance_grants',
          'wallet_transactions',
        ];
        const beforeUpgrade = await readSeedFingerprints(client);
        await runDatabaseMigrations(client);
        expect(
          (
            await client.query(
              "SELECT to_regclass('public.redemption_codes') AS name",
            )
          ).rows[0].name,
        ).toBeNull();
        const retired = await client.query(
          `SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace
           AND relname IN ('agent_profiles', 'agent_publications', 'site_releases',
           'shared_release_requests', 'reading_quality_samples', 'reading_quality_reviews')`,
        );
        expect(retired.rows).toEqual([]);
        const afterUpgrade = await readSeedFingerprints(client);
        for (const table of preservedTables) {
          expect(afterUpgrade[table]).toBe(beforeUpgrade[table]);
        }
        expect(
          (
            await client.query(
              "SELECT to_regclass('public.announcements') AS name",
            )
          ).rows[0].name,
        ).toBeNull();
        expect(
          (
            await client.query(
              "SELECT to_regclass('public.public_financial_ledger_entries') AS name",
            )
          ).rows[0].name,
        ).toBeNull();
        expect(
          (
            await client.query(
              "SELECT to_regclass('public.bazi_cases') AS name",
            )
          ).rows[0].name,
        ).toBeNull();
        expect(
          (
            await client.query(
              "SELECT to_regclass('public.agent_requests') AS name",
            )
          ).rows[0].name,
        ).toBe('agent_requests');
        expect(
          (
            await client.query(
              "SELECT purchased_coins FROM users WHERE id = 'synthetic-preserved-user'",
            )
          ).rows[0].purchased_coins,
        ).toBe('123.45');
        const { rows } = await client.query(
          'SELECT id, applied_at FROM schema_migrations ORDER BY id',
        );
        await runDatabaseMigrations(client);
        expect(
          (
            await client.query(
              'SELECT id, applied_at FROM schema_migrations ORDER BY id',
            )
          ).rows,
        ).toEqual(rows);
      });
    }, 30000);

    it('allows preinstalled extension objects in an otherwise empty schema', async () => {
      await withDatabase(async (client) => {
        await client.query('CREATE EXTENSION pg_trgm WITH SCHEMA public');
        await runDatabaseMigrations(client);
        expect(
          (
            await client.query(
              'SELECT count(*)::int AS count FROM schema_migrations',
            )
          ).rows[0].count,
        ).toBe(MIGRATIONS.length);
      });
    });

    it.each([
      ['table', 'CREATE TABLE synthetic_marker (id INTEGER)'],
      ['view', 'CREATE VIEW synthetic_marker AS SELECT 1 AS id'],
      ['sequence', 'CREATE SEQUENCE synthetic_marker'],
      [
        'function',
        "CREATE FUNCTION synthetic_marker() RETURNS INTEGER LANGUAGE SQL AS 'SELECT 1'",
      ],
      ['domain', 'CREATE DOMAIN synthetic_marker AS TEXT'],
      ['composite type', 'CREATE TYPE synthetic_marker AS (id INTEGER)'],
      ['collation', "CREATE COLLATION synthetic_marker (locale = 'C')"],
    ])('rejects an untracked schema containing a %s', async (_kind, sql) => {
      await withDatabase(async (client) => {
        await client.query(sql);
        await expect(runDatabaseMigrations(client)).rejects.toThrow(
          'no migration history',
        );
        expect(
          (await client.query("SELECT to_regclass('public.users') AS name"))
            .rows[0].name,
        ).toBeNull();
        expect(
          (
            await client.query(
              'SELECT count(*)::int AS count FROM schema_migrations',
            )
          ).rows[0].count,
        ).toBe(0);
      });
    });

    it('rolls back schema and covered IDs together, releases the lock and permits retry', async () => {
      await withDatabase(async (client) => {
        const failingClient = {
          query: async (sql: string, params?: unknown[]) => {
            if (params?.[0] === '0071_cleanup_invalid_phone_users') {
              return client.query('SELECT 1 / 0');
            }
            return client.query(sql, params);
          },
        } as pg.PoolClient;
        await expect(
          runDatabaseMigrations(failingClient),
        ).rejects.toMatchObject({ code: '22012' });
        expect(
          (await client.query("SELECT to_regclass('public.users') AS name"))
            .rows[0].name,
        ).toBeNull();
        expect(
          (
            await client.query(
              'SELECT count(*)::int AS count FROM schema_migrations',
            )
          ).rows[0].count,
        ).toBe(0);
        expect(
          (
            await client.query(
              "SELECT count(*)::int AS count FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()",
            )
          ).rows[0].count,
        ).toBe(0);
        await runDatabaseMigrations(client);
        expect(
          (
            await client.query(
              'SELECT count(*)::int AS count FROM schema_migrations',
            )
          ).rows[0].count,
        ).toBe(MIGRATIONS.length);
      });
    });

    it('serializes concurrent first startups', async () => {
      await withDatabase(async (first, pool) => {
        const peer = await pool.connect();
        try {
          await Promise.all([
            runDatabaseMigrations(first),
            runDatabaseMigrations(peer),
          ]);
          expect(
            (
              await first.query(
                'SELECT count(*)::int AS count FROM schema_migrations',
              )
            ).rows[0].count,
          ).toBe(MIGRATIONS.length);
        } finally {
          peer.release();
        }
      });
    });
  },
);

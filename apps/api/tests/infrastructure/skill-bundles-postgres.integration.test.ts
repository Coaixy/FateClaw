import { captureCapabilities, readProfile } from '#modules/agent/capabilities';
import {
  configureSkill,
  saveProfile,
  skillActivity,
} from '#modules/agent/owner-service';
import { rollBackRelease } from '#infrastructure/repositories/platform-skills-repository';
import { lookupSkill } from '../../../agent-runtime/src/pi-runtime/tools/official-knowledge.js';
import { costReport, setRate } from '#modules/billing/provider-costs';
import {
  saveSiteSkillDraft,
  trashPlatformSkill,
  restorePlatformSkill,
  setPlatformSkillRelease,
} from '#infrastructure/repositories/platform-skills-repository';
import { randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbPool, initDbPool } from '#infrastructure/db-pool';
import { runDatabaseMigrations } from '#infrastructure/migrations/runner';
import {
  createUserCustomSkill,
  getUserCustomSkill,
  updateUserCustomSkill,
} from './legacy-skill-fixture.js';
import {
  getCustomSkillForAdmin,
  getCustomSkillsForAdmin,
} from '#infrastructure/repositories/admin-repository';
import { importLegacySkillContent } from '#modules/skills/legacy-skill-import';
import { SkillRevisionConflictError } from '#modules/skills/skill-errors';
import { closeAgentDb } from '../../../agent-runtime/src/agent-db.js';

// The opt-in server must be disposable and allow CREATE DATABASE; no workspace .env is loaded.
const connectionString = process.env.FATECLAW_TEST_MIGRATIONS_DATABASE_URL;

describe.skipIf(!connectionString)(
  'database-backed user skill bundles PostgreSQL integration',
  () => {
    const databaseName = `fateclaw_skills_test_${randomUUID().replaceAll('-', '')}`;
    const originalDatabaseUrl = process.env.DATABASE_URL;
    const originalCacheRoot = process.env.FATECLAW_TEXT_SKILLS_DIR;
    const roots: string[] = [];
    let admin: pg.Pool;
    let db: pg.Pool;
    let created = false;

    function emptyDeployment(): string {
      const root = fs.mkdtempSync(
        path.join(os.tmpdir(), 'fateclaw-skill-deployment-'),
      );
      roots.push(root);
      process.env.FATECLAW_TEXT_SKILLS_DIR = root;
      return root;
    }

    beforeAll(async () => {
      admin = new pg.Pool({ connectionString, connectionTimeoutMillis: 5_000 });
      await admin.query(`CREATE DATABASE "${databaseName}"`);
      created = true;
      const url = new URL(connectionString!);
      url.pathname = `/${databaseName}`;
      process.env.DATABASE_URL = url.toString();
      db = initDbPool(url.toString());
      const client = await db.connect();
      try {
        await runDatabaseMigrations(client);
      } finally {
        client.release();
      }
      await db.query(
        "INSERT INTO users (id, created_at) VALUES ('skill-owner', NOW())",
      );
    });

    afterAll(async () => {
      await closeAgentDb();
      await closeDbPool();
      if (created) await admin.query(`DROP DATABASE "${databaseName}"`);
      await admin?.end();
      if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = originalDatabaseUrl;
      if (originalCacheRoot === undefined)
        delete process.env.FATECLAW_TEXT_SKILLS_DIR;
      else process.env.FATECLAW_TEXT_SKILLS_DIR = originalCacheRoot;
      for (const root of roots)
        fs.rmSync(root, { recursive: true, force: true });
    });

    it('pins one published revision, reads individual files and invalidates previously granted access on withdrawal', async () => {
      const draft = async (
        content: string,
        existing?: { id: string; baseRevision: string },
      ) => {
        const id = await saveSiteSkillDraft({
          name: '试验',
          files: [
            { path: 'SKILL.md', content },
            { path: 'docs/test.md', content: '只读参考内容' },
          ],
          existing,
        });
        const revision = (await getCustomSkillForAdmin(id))!.storage
          .current_revision_id!;
        return { id, revision };
      };
      const { id, revision } = await draft('最初版本');
      expect((await captureCapabilities(db)).skills).toEqual([]);
      expect(await configureSkill(id, '六爻', 87, 0)).toMatchObject({
        revision: 1,
      });
      expect(await configureSkill(id, '过期', 2, 0)).toBeUndefined();
      expect(await setPlatformSkillRelease(id, revision)).toBe('released');
      const caps = await captureCapabilities(db);
      expect(caps.skills[0]).toMatchObject({
        id,
        revision,
        priority: 87,
        scope: '六爻',
      });
      expect(JSON.stringify(caps)).not.toContain('只读参考内容');
      const access = {
        requestId: randomUUID(),
        executionId: randomUUID(),
        accountId: 'web:skill-owner',
        skills: caps.skills,
      };
      await db.query(
        `INSERT INTO agent_requests(request_id,execution_id,account_id,owner_user_id,session_id,state,input,runtime,deadline_at)
      VALUES($1,$2,$3,'skill-owner','session-test','running',$4,'{}',now()+interval '1 minute')`,
        [
          access.requestId,
          access.executionId,
          access.accountId,
          JSON.stringify({ capabilities: caps }),
        ],
      );
      const newer = await draft('新版', { id, baseRevision: revision });
      expect(await setPlatformSkillRelease(id, newer.revision)).toBe(
        'released',
      );
      expect(await lookupSkill(access, caps.skills[0], 'SKILL.md')).toEqual([
        { path: 'SKILL.md', body: '最初版本' },
      ]);
      expect(
        await lookupSkill(
          access,
          { ...caps.skills[0], revision: newer.revision },
          'SKILL.md',
        ),
      ).toEqual([]);
      expect(
        await lookupSkill(access, caps.skills[0], 'SKILL.md', '参考'),
      ).toEqual([{ path: 'docs/test.md', body: '只读参考内容' }]);
      expect(await lookupSkill(access, caps.skills[0], '../SKILL.md')).toEqual(
        [],
      );
      expect((await skillActivity(id))!.reads).toHaveLength(2);
      expect(await rollBackRelease(id, revision, newer.revision)).toBe(
        'released',
      );
      expect(await rollBackRelease(id, revision, newer.revision)).toBe('stale');
      expect((await captureCapabilities(db)).skills[0].revision).toBe(revision);
      expect(
        (await getCustomSkillForAdmin(id))!.storage.current_revision_id,
      ).toBe(newer.revision);
      await setPlatformSkillRelease(id, null);
      await setPlatformSkillRelease(id, newer.revision);
      const republished = (await captureCapabilities(db)).skills[0];
      expect(
        await lookupSkill(
          access,
          { ...caps.skills[0], generation: republished.generation },
          'SKILL.md',
        ),
      ).toEqual([]);
      expect(await lookupSkill(access, caps.skills[0], 'SKILL.md')).toEqual([]);
      await setPlatformSkillRelease(id, null);
    });
    it('preserves owner instruction revisions and freezes supplier costs for every call', async () => {
      const before = await readProfile();
      expect(
        await saveProfile({ ...before, identity: '测试角色' }),
      ).toMatchObject({ revision: before.revision + 1 });
      expect(await saveProfile(before)).toBeNull();
      expect((await captureCapabilities(db)).profile.identity).toBe('测试角色');
      await db.query(`INSERT INTO provider_rates(model_id,input_rate,output_rate) VALUES ('abc',10,20);
      INSERT INTO provider_usage(id,model_id,purpose,input_tokens,output_tokens,usage_known) VALUES
      ('test','abc','preview',100000,200000,true),('missing','unknown','preview',100,200,true),
      ('unbilled-attempt','abc','chat',100000,0,true);
      UPDATE provider_rates SET input_rate=500;
      `);
      const report = await costReport();
      expect(report.summary).toMatchObject({
        chat: 1,
        preview: 5,
        incomplete: 1,
        chat_unknown: 0,
        preview_unknown: 1,
        memory_unknown: 0,
      });
      await db.query(`INSERT INTO official_model_configs(id,model_key,pi_api,display_name,model_name)
      VALUES ('rated','rated','openai-responses','test','model');
      INSERT INTO official_model_pool_nodes(model_config_id,weight,pool_id) VALUES ('rated',1,'default');`);
      const rate = (await costReport()).rates.find((row) => row.id === 'rated');
      expect(await setRate(rate.id, 1, 2, rate.revision)).toBe(1);
      expect(await setRate(rate.id, 3, 4, rate.revision + 1)).toBe(0);
      expect(
        (await costReport()).rates.find((row) => row.id === 'rated'),
      ).toMatchObject({ input: 1, output: 2 });
    });

    it('keeps owner drafts separate from consumer accounts and pins only reviewed versions', async () => {
      const first = [{ path: 'SKILL.md', content: '# 站点知识' }];
      const id = await saveSiteSkillDraft({ name: '核对', files: first });
      const draft = await getCustomSkillForAdmin(id);
      expect(draft).toMatchObject({
        user_id: null,
        released_revision_id: null,
        files: first,
      });
      const baseRevision = draft!.storage.current_revision_id!;
      expect(await setPlatformSkillRelease(id, baseRevision)).toBe('released');
      const next = {
        name: '核对新版本',
        files: [{ path: 'SKILL.md', content: '# 新版' }],
        existing: { id, baseRevision },
      };
      await saveSiteSkillDraft(next);
      await expect(saveSiteSkillDraft(next)).rejects.toBeInstanceOf(
        SkillRevisionConflictError,
      );
      const saved = await getCustomSkillForAdmin(id);
      expect(saved!.released_revision_id).toBe(baseRevision);
      expect(saved!.storage.current_revision_id).not.toBe(baseRevision);
      expect((await captureCapabilities(db)).skills[0]).toMatchObject({
        name: '核对',
        revision: baseRevision,
      });
      await setPlatformSkillRelease(id, null);
    });

    it('withdraws a live revision with its draft and restores the complete skill disabled', async () => {
      const files = [{ path: 'SKILL.md', content: '# 第一版' }];
      const id = await saveSiteSkillDraft({ name: '站点技能', files });
      const original = (await getCustomSkillForAdmin(id))!;
      const first = original.storage.current_revision_id!;
      await setPlatformSkillRelease(id, first);
      await saveSiteSkillDraft({
        name: '站点技能',
        files: [{ path: 'SKILL.md', content: '# 第二版' }],
        existing: { id, baseRevision: first },
      });
      const saved = (await getCustomSkillForAdmin(id))!;
      const current = saved.storage.current_revision_id!;
      expect(await trashPlatformSkill(id, first)).toBe('stale');
      expect(
        (await captureCapabilities(db)).skills.filter((ref) => ref.id === id),
      ).toHaveLength(1);
      expect(await trashPlatformSkill(id, current)).toBe('trashed');
      expect(await trashPlatformSkill(id, current)).toBe('missing');
      expect(await getCustomSkillForAdmin(id)).toBeUndefined();
      expect((await getCustomSkillsForAdmin({})).some((s) => s.id === id)).toBe(
        false,
      );
      const bin = (await getCustomSkillsForAdmin({ trashed: true })).find(
        (s) => s.id === id,
      );
      expect(bin?.trashed_at).toBeTruthy();
      expect(bin?.released_revision_id).toBeNull();
      expect(
        (await captureCapabilities(db)).skills.filter((ref) => ref.id === id),
      ).toEqual([]);
      expect(await setPlatformSkillRelease(id, current)).toBe('stale');
      await expect(
        saveSiteSkillDraft({
          name: '已删除',
          files,
          existing: { id, baseRevision: current },
        }),
      ).rejects.toBeInstanceOf(SkillRevisionConflictError);
      expect(await restorePlatformSkill(id)).toBe('restored');
      expect(await restorePlatformSkill(id)).toBe('missing');
      expect(await getCustomSkillForAdmin(id)).toEqual({
        ...saved,
        released_revision_id: null,
      });
      expect(
        (await captureCapabilities(db)).skills.filter((ref) => ref.id === id),
      ).toEqual([]);
      expect(await setPlatformSkillRelease(id, current)).toBe('released');
      await setPlatformSkillRelease(id, null);
    });

    it('keeps historical author data untouched during concurrent removal and publication', async () => {
      const original = await createSkill('historic-trash');
      const read = async () =>
        (
          await db.query('SELECT * FROM user_custom_skills WHERE id=$1', [
            original.id,
          ])
        ).rows;
      const before = await read();
      await Promise.all([
        trashPlatformSkill(original.id, original.revision_id),
        setPlatformSkillRelease(original.id, original.revision_id),
      ]);
      expect(await read()).toEqual(before);
      expect(
        (await captureCapabilities(db)).skills.filter(
          (ref) => ref.id === original.id,
        ),
      ).toEqual([]);
      expect(await restorePlatformSkill(original.id)).toBe('restored');
      expect(await read()).toEqual(before);
      expect(
        (await captureCapabilities(db)).skills.filter(
          (ref) => ref.id === original.id,
        ),
      ).toEqual([]);
      expect(await getCustomSkillForAdmin(original.id)).toMatchObject({
        user_id: 'skill-owner',
        files: original.files,
      });
    });

    it('does not restore legacy deletions or remove system charts', async () => {
      const legacy = await createSkill('legacy-removed');
      await db.query(
        'UPDATE user_custom_skills SET deleted_at=NOW() WHERE id=$1',
        [legacy.id],
      );
      expect(await restorePlatformSkill(legacy.id)).toBe('missing');
      expect(await trashPlatformSkill('bazi-paipan', null)).toBe('missing');
      expect(await restorePlatformSkill('bazi-paipan')).toBe('missing');
      expect(await getCustomSkillsForAdmin({ trashed: true })).toEqual([]);
    });

    it('uses PostgreSQL as the canonical source across edits and deployments without a disk cache', async () => {
      const firstRoot = emptyDeployment();
      const files = [
        {
          path: 'SKILL.md',
          content:
            '---\nname: Database Skill\ndescription: Synthetic knowledge\n---\n# Skill',
        },
        { path: 'docs/中文.md', content: '跨区域知识' },
        { path: 'examples/example.py', content: 'print("example")' },
      ];
      const createdSkill = await createUserCustomSkill({
        id: 'database-skill',
        user_id: 'skill-owner',
        skill_name: 'Database Skill',
        dir_name: 'database-skill',
        files,
      });
      expect(createdSkill.files).toEqual(files);
      expect(fs.readdirSync(firstRoot)).toEqual([]);
      expect((await getCustomSkillForAdmin('database-skill'))?.files).toEqual(
        files,
      );
      const { rows } = await db.query(
        'SELECT files FROM skill_content_revisions WHERE id = $1',
        [createdSkill.revision_id],
      );
      expect(rows[0].files).toEqual(files);

      expect((await captureCapabilities(db)).skills).toEqual([]);
      expect(await setPlatformSkillRelease('database-skill', 'old')).toBe(
        'stale',
      );
      expect(
        await setPlatformSkillRelease(
          'database-skill',
          createdSkill.revision_id!,
        ),
      ).toBe('released');
      expect((await captureCapabilities(db)).skills).toMatchObject([
        {
          id: 'database-skill',
          revision: createdSkill.revision_id,
          checksum: createdSkill.checksum,
        },
      ]);
      expect(fs.readdirSync(firstRoot)).toEqual([]);
      fs.rmSync(firstRoot, { recursive: true });
      expect(
        (await getUserCustomSkill('database-skill', 'skill-owner'))?.files,
      ).toEqual(files);
      const replacement = [
        files[0],
        { path: 'docs/中文.md', content: 'Updated knowledge' },
      ];
      const updated = await updateUserCustomSkill(
        'database-skill',
        'skill-owner',
        { files: replacement, base_revision_id: createdSkill.revision_id },
      );
      expect(updated?.files).toEqual(replacement);
      expect((await captureCapabilities(db)).skills[0].revision).toBe(
        createdSkill.revision_id,
      );
      await setPlatformSkillRelease('database-skill', null);
      expect((await captureCapabilities(db)).skills).toEqual([]);
      expect(await getCustomSkillForAdmin('database-skill')).toMatchObject({
        released_revision_id: null,
        storage: { revision_count: 2 },
      });
      expect(updated?.checksum).not.toBe(createdSkill.checksum);
      const secondRoot = emptyDeployment();
      expect((await getCustomSkillForAdmin('database-skill'))?.files).toEqual(
        replacement,
      );
      expect(fs.readdirSync(secondRoot)).toEqual([]);
    });
    async function createSkill(id: string) {
      return createUserCustomSkill({
        id,
        user_id: 'skill-owner',
        skill_name: id,
        dir_name: id,
        files: [{ path: 'SKILL.md', content: `# ${id}` }],
      });
    }

    it('keeps a selected old revision available even after an edit', async () => {
      const before = await createSkill('revision-race');
      await updateUserCustomSkill(before.id, 'skill-owner', {
        base_revision_id: before.revision_id,
        files: [{ path: 'SKILL.md', content: '# Changed' }],
      });
      const { rows } = await db.query(
        'SELECT files FROM skill_content_revisions WHERE skill_id=$1 AND id=$2',
        [before.id, before.revision_id],
      );
      expect(rows[0]?.files).toEqual(before.files);
    });

    it('accepts only one concurrent save from a base revision and rolls back conflicting metadata and content', async () => {
      const before = await createSkill('concurrent-saves');
      const results = await Promise.allSettled(
        ['One', 'Two'].map((name) =>
          updateUserCustomSkill(before.id, 'skill-owner', {
            base_revision_id: before.revision_id,
            skill_name: name,
            files: [{ path: 'SKILL.md', content: `# ${name}` }],
          }),
        ),
      );
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const failure = results.find(
        (result) => result.status === 'rejected',
      ) as PromiseRejectedResult;
      expect(failure.reason).toBeInstanceOf(SkillRevisionConflictError);
      const winner = (
        results.find(
          (result) => result.status === 'fulfilled',
        ) as PromiseFulfilledResult<NonNullable<typeof before>>
      ).value;
      const current = await getUserCustomSkill(before.id, 'skill-owner');
      expect(current?.revision_id).toBe(winner.revision_id);
      expect(current?.files).toEqual(winner.files);
      expect(current?.skill_name).toBe(winner.skill_name);
      const count = await db.query(
        'SELECT COUNT(*)::int AS count FROM skill_content_revisions WHERE skill_id = $1',
        [before.id],
      );
      expect(count.rows[0].count).toBe(2);
    });

    it('enforces immutable revisions and same-skill pointers, and rolls back failed saves without orphan revisions', async () => {
      const before = await createSkill('atomic-save');
      const other = await createSkill('other-content-owner');
      await expect(
        db.query(
          'UPDATE skill_content_revisions SET files = $1 WHERE id = $2',
          [
            JSON.stringify([{ path: 'SKILL.md', content: '# Modified' }]),
            before.revision_id,
          ],
        ),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        db.query(
          'UPDATE user_custom_skills SET current_revision_id = $1 WHERE id = $2',
          [other.revision_id, before.id],
        ),
      ).rejects.toMatchObject({ code: '23503' });
      await expect(
        updateUserCustomSkill(before.id, 'skill-owner', {
          base_revision_id: before.revision_id,
          dir_name: other.dir_name,
          files: [{ path: 'SKILL.md', content: '# Fails' }],
        }),
      ).rejects.toMatchObject({ code: '23505' });
      expect(
        (await getUserCustomSkill(before.id, 'skill-owner'))?.revision_id,
      ).toBe(before.revision_id);
      const count = await db.query(
        'SELECT COUNT(*)::int AS count FROM skill_content_revisions WHERE skill_id = $1',
        [before.id],
      );
      expect(count.rows[0].count).toBe(1);
    });

    it('reports current database metadata and bounded revision history without file bodies in the admin list', async () => {
      const initial = await createSkill('admin-metadata');
      let current = initial;
      for (let index = 0; index < 21; index += 1) {
        current = (await updateUserCustomSkill(initial.id, 'skill-owner', {
          base_revision_id: current.revision_id,
          files: [
            { path: 'SKILL.md', content: `# Revision ${index}` },
            { path: 'docs/detail.md', content: 'Private knowledge' },
          ],
        }))!;
      }
      const summary = (
        await getCustomSkillsForAdmin({ userId: 'skill-owner' })
      ).find((skill) => skill.id === initial.id)!;
      expect(summary).not.toHaveProperty('files');
      expect(summary).not.toHaveProperty('revisions');
      expect(summary.storage).toMatchObject({
        state: 'stored',
        current_revision_id: current.revision_id,
        revision_count: 22,
        file_count: 2,
        format_version: 1,
        import_status: null,
      });
      const detail = (await getCustomSkillForAdmin(initial.id))!;
      expect(detail.storage).toEqual(summary.storage);
      expect(detail.files).toEqual(current.files);
      expect(detail.content_length).toBe(current.content_length);
      expect(detail.storage.revision_created_at).toBeTruthy();
      expect(detail.revisions).toHaveLength(20);
      expect(detail.revisions[0]).toMatchObject({
        id: current.revision_id,
        checksum: current.checksum,
        file_count: 2,
      });
      expect(
        detail.revisions.some(
          (revision) => revision.id === initial.revision_id,
        ),
      ).toBe(false);
      expect(await getCustomSkillForAdmin('absent-skill')).toBeUndefined();
    });

    it('records legacy import outcomes durably, retries missing files, and never duplicates completed imports', async () => {
      const location = emptyDeployment();
      const legacy = path.join(location, 'legacy');
      fs.mkdirSync(path.join(legacy, 'docs'), { recursive: true });
      fs.writeFileSync(path.join(legacy, 'SKILL.md'), '# Legacy');
      fs.writeFileSync(path.join(legacy, 'docs/中文.md'), 'Legacy knowledge');
      const files = [
        { path: 'SKILL.md', content: '# Legacy' },
        { path: 'docs/中文.md', content: 'Legacy knowledge' },
      ];
      const hash = createHash('sha256');
      for (const file of [...files].sort((a, b) =>
        a.path.localeCompare(b.path),
      ))
        hash.update(file.path).update('\0').update(file.content).update('\0');
      await db.query(
        `INSERT INTO user_custom_skills
        (id, user_id, skill_name, dir_name, bundle_uri, checksum, install_status)
        VALUES ('legacy-skill', 'skill-owner', 'Legacy', 'legacy', $1, $2, 'installed'),
          ('missing-legacy', 'skill-owner', 'Missing', 'missing', $3, NULL, 'installed'),
          ('private-legacy','skill-owner','Private','private',$1,NULL,'installed'),
          ('skipped-legacy','skill-owner','Skipped','skipped',$1,NULL,'installed')`,
        [legacy, hash.digest('hex'), path.join(location, 'missing')],
      );
      await db.query(
        "UPDATE user_custom_skills SET visibility='shared' WHERE id IN ('legacy-skill','missing-legacy','skipped-legacy')",
      );
      const ids = ['legacy-skill', 'missing-legacy', 'private-legacy'];
      expect(await importLegacySkillContent(db, ids)).toEqual({
        migrated: 1,
        missing: 1,
        mismatched: 0,
        invalid: 0,
      });
      expect(
        (
          await db.query(
            "SELECT 1 FROM user_custom_skills WHERE id IN ('skipped-legacy','private-legacy') AND current_revision_id IS NULL",
          )
        ).rowCount,
      ).toBe(2);
      const statuses = await db.query(
        'SELECT skill_id, status, error_code FROM skill_content_imports ORDER BY skill_id',
      );
      expect(statuses.rows).toContainEqual({
        skill_id: 'legacy-skill',
        status: 'complete',
        error_code: null,
      });
      expect(statuses.rows).toContainEqual({
        skill_id: 'missing-legacy',
        status: 'missing',
        error_code: 'legacy_files_missing',
      });
      fs.rmSync(legacy, { recursive: true });
      expect(
        (await getUserCustomSkill('legacy-skill', 'skill-owner'))?.files,
      ).toEqual(files);
      fs.mkdirSync(path.join(location, 'missing'));
      fs.writeFileSync(path.join(location, 'missing/SKILL.md'), '# Recovered');
      const [first, second] = await Promise.all([
        importLegacySkillContent(db, ids),
        importLegacySkillContent(db, ids),
      ]);
      expect(first.migrated + second.migrated).toBe(1);
      expect(await importLegacySkillContent(db, ids)).toEqual({
        migrated: 0,
        missing: 0,
        mismatched: 0,
        invalid: 0,
      });
      const count = await db.query(
        "SELECT COUNT(*)::int AS count FROM skill_content_revisions WHERE skill_id IN ('legacy-skill', 'missing-legacy')",
      );
      expect(count.rows[0].count).toBe(2);
    });

    it('keeps invalid or mismatched legacy content pending with durable reasons and no partial revisions', async () => {
      const location = emptyDeployment();
      for (const name of ['mismatched', 'invalid']) {
        fs.mkdirSync(path.join(location, name));
        fs.writeFileSync(
          path.join(location, name, 'SKILL.md'),
          name === 'invalid' ? 'invalid\0text' : '# Mismatched',
        );
      }
      await db.query(
        `INSERT INTO user_custom_skills
        (id, user_id, skill_name, dir_name, bundle_uri, checksum)
        VALUES ('legacy-mismatched', 'skill-owner', 'Mismatched', 'legacy-mismatched', $1, $2),
          ('legacy-invalid', 'skill-owner', 'Invalid', 'legacy-invalid', $3, NULL)`,
        [
          path.join(location, 'mismatched'),
          'a'.repeat(64),
          path.join(location, 'invalid'),
        ],
      );
      const ids = ['legacy-mismatched', 'legacy-invalid'];
      await db.query(
        "UPDATE user_custom_skills SET visibility='shared' WHERE id=ANY($1::text[])",
        [ids],
      );
      expect(await importLegacySkillContent(db, ids)).toEqual({
        migrated: 0,
        missing: 0,
        mismatched: 1,
        invalid: 1,
      });
      const statuses =
        await db.query(`SELECT skill_id, status, error_code FROM skill_content_imports
        WHERE skill_id IN ('legacy-mismatched', 'legacy-invalid') ORDER BY skill_id`);
      expect(statuses.rows).toEqual([
        {
          skill_id: 'legacy-invalid',
          status: 'invalid',
          error_code: 'legacy_content_invalid',
        },
        {
          skill_id: 'legacy-mismatched',
          status: 'mismatched',
          error_code: 'legacy_checksum_mismatch',
        },
      ]);
      const count =
        await db.query(`SELECT COUNT(*)::int AS count FROM skill_content_revisions
        WHERE skill_id IN ('legacy-mismatched', 'legacy-invalid')`);
      expect(count.rows[0].count).toBe(0);
      const failed = (await getCustomSkillForAdmin('legacy-mismatched'))!;
      expect(failed.storage).toMatchObject({
        state: 'mismatched',
        current_revision_id: null,
        revision_count: 0,
        file_count: 0,
        import_error_code: 'legacy_checksum_mismatch',
      });
      expect(failed.files).toEqual([]);
      expect(failed.revisions).toEqual([]);
    });
  },
);

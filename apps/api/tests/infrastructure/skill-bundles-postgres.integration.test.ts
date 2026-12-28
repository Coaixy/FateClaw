import { it, expect } from 'vitest';
import Fastify from 'fastify';
import { isolatedDatabase } from '../isolated-db.js';
import { captureCapabilities } from '#modules/agent/capabilities';
import { configureSkill, skillActivity } from '#modules/agent/owner-service';
import {
  rollBackRelease,
  saveSiteSkillDraft,
  setPlatformSkillRelease,
} from '#infrastructure/repositories/platform-skills-repository';
import {
  getSiteSkill,
  listSiteSkills,
} from '#infrastructure/repositories/admin-repository';
import { adminSkillsRoutes } from '#interfaces/http/admin-skills-routes';
import { createHost } from '#runtime/turns/host';
isolatedDatabase(
  'site skill drafts, immutable versions and revocation',
  (db) => {
    it('pins one published revision, reads individual files and invalidates previously granted access on withdrawal', async () => {
      const draft = async (
        content: string,
        existing?: { id: string; baseRevision: string },
      ) => {
        const id = await saveSiteSkillDraft({
          name: content,
          files: [
            { path: 'SKILL.md', content },
            { path: 'docs/test.md', content: '只读参考内容' },
          ],
          existing,
        });
        const revision = (await getSiteSkill(id))!.current_revision_id;
        return { id, revision };
      };
      const { id, revision } = await draft('最初版本');
      expect((await captureCapabilities(db())).skills).toEqual([]);
      expect(await configureSkill(id, '六爻', 87, 0)).toMatchObject({
        revision: 1,
      });
      expect(await configureSkill(id, '过期', 2, 0)).toBeUndefined();
      expect(await setPlatformSkillRelease(id, revision)).toBe('released');
      const caps = await captureCapabilities(db());
      expect(caps.skills[0]).toMatchObject({
        id,
        revision,
        priority: 87,
        scope: '六爻',
      });
      const listed = (await listSiteSkills({})).find(
        (skill) => skill.id === id,
      );
      expect(listed?.catalogue_description).toBe(caps.skills[0].scope);
      expect(listed?.description).not.toBe('六爻');
      expect((await getSiteSkill(id))?.revisions[0]).toMatchObject({
        id: revision,
        file_count: 2,
      });
      expect(JSON.stringify(caps)).not.toContain('只读参考内容');
      await db()
        .query(`insert into users(id,created_at) values ('skill-owner',now());
       insert into chat_sessions(id,user_id) values('skill-session','skill-owner');
       insert into messages(id,session_id,user_id,role,content) values('question','skill-session','skill-owner','user','试验')`);
      const {
        rows: [turn],
      } = await db().query(
        `INSERT INTO turns(request_id,execution_id,owner_user_id,session_id,user_message_id,state,input,runtime,memory_scope,lease_until,deadline_at)
      VALUES('reading','exec','skill-owner','skill-session','question','running',$1,'{}','{}',now()+interval '1 minute',now()+interval '1 minute') returning *`,
        [{ capabilities: caps }],
      );
      const { host } = createHost(turn, new AbortController());
      expect(await host.skillDocuments()).toMatchObject([{ id }]);
      const newer = await draft('新版', { id, baseRevision: revision });
      expect(await setPlatformSkillRelease(id, newer.revision)).toBe(
        'released',
      );
      expect(await host.readReference(caps.skills[0], 'SKILL.md')).toEqual([
        { path: 'SKILL.md', body: '最初版本' },
      ]);
      expect(
        await host.readReference(
          { ...caps.skills[0], revision: newer.revision },
          'SKILL.md',
        ),
      ).toEqual([]);
      expect(
        await host.readReference(caps.skills[0], 'SKILL.md', '参考'),
      ).toEqual([{ path: 'docs/test.md', body: '只读参考内容' }]);
      expect(await host.readReference(caps.skills[0], '../SKILL.md')).toEqual(
        [],
      );
      expect((await skillActivity(id))!.reads).toHaveLength(2);
      expect(await rollBackRelease(id, revision, newer.revision)).toBe(
        'released',
      );
      expect(await rollBackRelease(id, revision, newer.revision)).toBe('stale');
      expect((await captureCapabilities(db())).skills[0].revision).toBe(
        revision,
      );
      expect((await getSiteSkill(id))!.current_revision_id).toBe(
        newer.revision,
      );
      expect((await captureCapabilities(db())).skills[0].name).toBe('最初版本');
      await setPlatformSkillRelease(id, null);
      expect(await host.skillDocuments()).toEqual([]);
      expect(
        (
          await db().query(
            `select cancel_requested_at from turns where request_id='reading'`,
          )
        ).rows[0].cancel_requested_at,
      ).not.toBeNull();

      await setPlatformSkillRelease(id, newer.revision);
      const republished = (await captureCapabilities(db())).skills[0];
      expect(
        await host.readReference(
          { ...caps.skills[0], generation: republished.generation },
          'SKILL.md',
        ),
      ).toEqual([]);
      expect(await host.readReference(caps.skills[0], 'SKILL.md')).toEqual([]);
      await setPlatformSkillRelease(id, null);
    });

    it('accepts just one simultaneous edit and restores a deleted skill unpublished through the admin API', async () => {
      const app = Fastify();
      app.addHook('onRequest', async (request) => {
        if (request.headers['x-owner'])
          request.adminPrincipal = {
            role: 'owner',
            scopes: ['admin:*'],
            home_path: '/admin/overview',
          };
      });
      await app.register(adminSkillsRoutes, { prefix: '/api/admin' });
      const headers = { 'x-owner': 'admin' };
      const draft = (
        name: string,
        existing?: { id: string; baseRevision: string },
      ) =>
        app.inject({
          url: '/api/admin/skills/drafts',
          method: 'POST',
          headers,
          payload: {
            name,
            files: [{ path: 'SKILL.md', content: '正文 ' + name }],
            existing,
          },
        });
      try {
        expect(
          (
            await app.inject({
              url: '/api/admin/skills/drafts',
              method: 'POST',
              payload: {},
            })
          ).statusCode,
        ).toBe(403);
        const first = await draft('对照');
        expect(first.statusCode).toBe(200);
        const { id, current_revision_id: baseRevision } = first.json();
        const url = '/api/admin/skills/site/' + id;
        const release = (revision_id: string) =>
          app.inject({
            url: url + '/release',
            method: 'PUT',
            headers,
            payload: { revision_id },
          });
        expect((await release(baseRevision)).statusCode).toBe(200);
        const both = await Promise.all([
          draft('改动甲', { id, baseRevision }),
          draft('改动乙', { id, baseRevision }),
        ]);
        expect(both.map((x) => x.statusCode).sort()).toEqual([200, 409]);
        const saved = both.find((x) => x.statusCode === 200)!.json();
        expect(saved).toMatchObject({
          released_revision_id: baseRevision,
          revision_count: 2,
          files: [{ content: '正文 ' + saved.skill_name }],
        });
        expect((await release(baseRevision)).statusCode).toBe(409);
        expect(
          (await captureCapabilities(db())).skills.map((x) => x.name),
        ).toEqual(['对照']);
        const listing = await app.inject({
          url: '/api/admin/skills/site',
          headers,
        });
        expect(listing.body).not.toContain('正文');
        expect(
          listing.json().find((x: { id: string }) => x.id === id),
        ).not.toHaveProperty('files');
        const remove = (revision_id: string) =>
          app.inject({
            url,
            method: 'DELETE',
            headers,
            payload: { revision_id },
          });
        expect((await remove(baseRevision)).statusCode).toBe(409);
        expect((await remove(saved.current_revision_id)).statusCode).toBe(200);
        expect((await app.inject({ url, headers })).statusCode).toBe(404);
        expect(
          (
            await app.inject({ url: '/api/admin/skills/trash', headers })
          ).json(),
        ).toMatchObject([{ id }]);
        expect((await captureCapabilities(db())).skills).toEqual([]);
        expect(
          (await app.inject({ url: url + '/restore', method: 'POST', headers }))
            .statusCode,
        ).toBe(200);
        expect((await app.inject({ url, headers })).json()).toMatchObject({
          released_revision_id: null,
          revision_count: 2,
          current_revision_id: saved.current_revision_id,
          files: saved.files,
        });
      } finally {
        await app.close();
      }
    });
    it('enforces immutable bodies and prevents pointing to another skill revision', async () => {
      const ids = await Promise.all(
        ['甲', '乙'].map((name) =>
          saveSiteSkillDraft({
            name,
            files: [{ path: 'SKILL.md', content: name }],
          }),
        ),
      );
      const { rows } = await db().query(
        'select id,current_revision_id from site_skills where id=any($1::text[])',
        [ids],
      );
      expect(rows).toHaveLength(2);
      await expect(
        db().query(`UPDATE skill_revisions SET files='[]' WHERE id=$1`, [
          rows[0].current_revision_id,
        ]),
      ).rejects.toMatchObject({ code: '23514' });
      for (const field of ['current_revision_id', 'released_revision_id']) {
        const generation =
          field === 'released_revision_id'
            ? ',generation=gen_random_uuid()'
            : '';
        await expect(
          db().query(
            'UPDATE site_skills SET ' +
              field +
              '=$1' +
              generation +
              ' WHERE id=$2',
            [rows[0].current_revision_id, rows[1].id],
          ),
        ).rejects.toMatchObject({ code: '23503' });
      }
    });
  },
);

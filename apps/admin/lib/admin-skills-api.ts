import { adminRequest } from './admin-http';
import type {
  AdminSkillGlobalConfig,
  AdminSiteSkill,
  AdminSiteSkillSummary,
} from './admin-api';

export const adminSkillsApi = {
  globalSkills: () =>
    adminRequest<AdminSkillGlobalConfig[]>('/api/admin/skills/global'),
  setSkillGlobalEnabled: (name: string, enabled: boolean) =>
    adminRequest<{ success: boolean }>(
      `/api/admin/skills/global/${encodeURIComponent(name)}/${enabled ? 'enable' : 'disable'}`,
      { method: 'POST' },
    ),
  siteSkills: () =>
    adminRequest<AdminSiteSkillSummary[]>('/api/admin/skills/site'),
  deletedSkills: (signal?: AbortSignal) =>
    adminRequest<AdminSiteSkillSummary[]>('/api/admin/skills/trash', {
      signal,
      cache: 'no-store',
    }),
  deleteSkill: (id: string, revisionId: string | null) =>
    adminRequest<{ success: boolean }>(
      '/api/admin/skills/site/' + encodeURIComponent(id),
      { method: 'DELETE', body: JSON.stringify({ revision_id: revisionId }) },
    ),
  restoreSkill: (id: string) =>
    adminRequest<{ success: boolean }>(
      '/api/admin/skills/site/' + encodeURIComponent(id) + '/restore',
      { method: 'POST' },
    ),
  siteSkill: (id: string) =>
    adminRequest<AdminSiteSkill>(
      `/api/admin/skills/site/${encodeURIComponent(id)}`,
    ),
  saveSiteSkillDraft: (data: {
    name: string;
    files: AdminSiteSkill['files'];
    existing?: { id: string; baseRevision: string };
  }) =>
    adminRequest<AdminSiteSkill>('/api/admin/skills/drafts', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  setSkillRelease: (id: string, revisionId: string | null) =>
    adminRequest<AdminSiteSkill>(
      `/api/admin/skills/site/${encodeURIComponent(id)}/release`,
      { method: 'PUT', body: JSON.stringify({ revision_id: revisionId }) },
    ),
};

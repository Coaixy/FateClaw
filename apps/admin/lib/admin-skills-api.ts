import { adminRequest } from './admin-http';
import type {
  AdminSkillGlobalConfig,
  AdminCustomSkill,
  AdminCustomSkillSummary,
} from './admin-api';

export const adminSkillsApi = {
  globalSkills: () =>
    adminRequest<AdminSkillGlobalConfig[]>('/api/admin/skills/global'),
  setSkillGlobalEnabled: (name: string, enabled: boolean) =>
    adminRequest<{ success: boolean }>(
      `/api/admin/skills/global/${encodeURIComponent(name)}/${enabled ? 'enable' : 'disable'}`,
      { method: 'POST' },
    ),
  customSkills: (opts?: { user_id?: string }) => {
    const params = new URLSearchParams();
    if (opts?.user_id) params.set('user_id', opts.user_id);
    const qs = params.toString();
    return adminRequest<AdminCustomSkillSummary[]>(
      `/api/admin/skills/custom${qs ? `?${qs}` : ''}`,
    );
  },
  deletedSkills: (signal?: AbortSignal) =>
    adminRequest<AdminCustomSkillSummary[]>('/api/admin/skills/trash', {
      signal,
      cache: 'no-store',
    }),
  deleteSkill: (id: string, revisionId: string | null) =>
    adminRequest<{ success: boolean }>(
      '/api/admin/skills/custom/' + encodeURIComponent(id),
      { method: 'DELETE', body: JSON.stringify({ revision_id: revisionId }) },
    ),
  restoreSkill: (id: string) =>
    adminRequest<{ success: boolean }>(
      '/api/admin/skills/custom/' + encodeURIComponent(id) + '/restore',
      { method: 'POST' },
    ),
  customSkill: (id: string) =>
    adminRequest<AdminCustomSkill>(
      `/api/admin/skills/custom/${encodeURIComponent(id)}`,
    ),
  saveSiteSkillDraft: (data: {
    name: string;
    files: AdminCustomSkill['files'];
    existing?: { id: string; baseRevision: string };
  }) =>
    adminRequest<AdminCustomSkill>('/api/admin/skills/drafts', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  setSkillRelease: (id: string, revisionId: string | null) =>
    adminRequest<AdminCustomSkill>(
      `/api/admin/skills/custom/${encodeURIComponent(id)}/release`,
      { method: 'PUT', body: JSON.stringify({ revision_id: revisionId }) },
    ),
};

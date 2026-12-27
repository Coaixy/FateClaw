'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, BookOpen, FolderClock } from 'lucide-react';
import { admin, type AdminCustomSkill } from '@/lib/admin-api';
import { useToast } from '@/lib/use-toast';
import { SkillOperations } from '@/components/skills/skill-operations';
import { SkillDraftEditor } from '@/components/skills/skill-draft-editor';
import { SkillReleaseControl } from '@/components/skills/skill-release-control';
import { SkillFileBrowser } from '@/components/skills/skill-file-browser';
import { PageHeading } from '@/components/ui/workspace';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';
import { formatSkillDate, SKILL_STORAGE_META } from '@/lib/skill-storage';

function SkillDocument() {
  const params = useSearchParams();
  const id = params.get('id');
  const [skill, setSkill] = useState<AdminCustomSkill>();
  const [error, setError] = useState('');
  const [copy, setCopy] = useState(false);
  const [editor, setEditor] = useState({ busy: false, dirty: false });
  const [deleted, setDeleted] = useState(false);
  useEffect(() => {
    if (deleted) window.location.replace('/skills/#reading');
  }, [deleted]);
  const { toast } = useToast();
  useEffect(() => {
    if (!id) return;
    let active = true;
    admin
      .customSkill(id)
      .then((row) => {
        if (active) setSkill(row);
      })
      .catch((err) => {
        if (active)
          setError(err instanceof Error ? err.message : '技能读取失败');
      });
    return () => {
      active = false;
    };
  }, [id]);
  if (deleted) return <AdminLoadingState label="已移到回收站" />;
  const original = !!skill?.user_id;
  const pending =
    skill?.released_revision_id &&
    skill.storage.current_revision_id !== skill.released_revision_id;
  return (
    <div className="desk-stack">
      <a className="desk-button w-fit" href="/skills/#reading">
        <ArrowLeft size={15} />
        解读技能
      </a>
      <PageHeading
        title={!id ? '新建解读技能' : original ? '历史技能' : '编辑解读技能'}
        icon={BookOpen}
      >
        {skill && (
          <>
            <span className="desk-muted">
              {pending
                ? '已有新版待应用'
                : skill.released_revision_id
                  ? '已启用'
                  : '未启用'}
            </span>
            <SkillReleaseControl
              skill={skill}
              onChanged={setSkill}
              disabled={editor.busy}
              dirty={editor.dirty}
              onDeleted={() => setDeleted(true)}
            />
          </>
        )}
      </PageHeading>
      {error ? (
        <AdminAlert tone="error">{error}</AdminAlert>
      ) : id && !skill ? (
        <AdminLoadingState />
      ) : (
        <>
          {skill && (
            <SkillOperations
              key={skill.id + skill.storage.current_revision_id}
              dirty={editor.dirty || editor.busy}
              skill={skill}
              onChanged={setSkill}
            />
          )}
          {original && skill && (
            <section className="desk-panel agent-row">
              <i className="agent-stamp">
                <FolderClock />
              </i>
              <div className="agent-copy">
                <h3>{skill.skill_name}</h3>
                <p>
                  原件 {skill.id.slice(0, 8)} ·{' '}
                  {formatSkillDate(skill.updated_at)}。另存后可独立编辑和启用。
                </p>
              </div>
              {!copy && skill.files.length > 0 && (
                <button className="desk-button" onClick={() => setCopy(true)}>
                  编辑副本
                </button>
              )}
            </section>
          )}
          {skill && !skill.files.length ? (
            <AdminAlert tone="warning">
              {SKILL_STORAGE_META[skill.storage.state].description}
            </AdminAlert>
          ) : original && !copy && skill ? (
            <SkillFileBrowser
              files={skill.files}
              revisionId={skill.storage.current_revision_id}
            />
          ) : (
            <SkillDraftEditor
              key={skill?.storage.current_revision_id ?? 'new'}
              skill={skill}
              onEditorState={setEditor}
              onSaved={(next) => {
                setSkill(next);
                toast(
                  'success',
                  next.released_revision_id
                    ? '已保存草稿，应用新版后生效'
                    : '已保存草稿',
                );
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
export default function SkillDetailPage() {
  return (
    <Suspense fallback={<AdminLoadingState />}>
      <SkillDocument />
    </Suspense>
  );
}

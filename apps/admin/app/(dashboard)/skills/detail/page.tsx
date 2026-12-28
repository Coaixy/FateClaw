'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, BookOpen } from 'lucide-react';
import { admin, type AdminSiteSkill } from '@/lib/admin-api';
import { useToast } from '@/lib/use-toast';
import { SkillOperations } from '@/components/skills/skill-operations';
import { SkillDraftEditor } from '@/components/skills/skill-draft-editor';
import { SkillReleaseControl } from '@/components/skills/skill-release-control';
import { PageHeading } from '@/components/ui/workspace';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';

function SkillDocument() {
  const params = useSearchParams();
  const id = params.get('id');
  const [skill, setSkill] = useState<AdminSiteSkill>();
  const [error, setError] = useState('');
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
      .siteSkill(id)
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
  const pending =
    skill?.released_revision_id &&
    skill.current_revision_id !== skill.released_revision_id;
  return (
    <div className="desk-stack">
      <a className="desk-button w-fit" href="/skills/#reading">
        <ArrowLeft size={15} />
        解读技能
      </a>
      <PageHeading
        title={!id ? '新建解读技能' : '编辑解读技能'}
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
              key={skill.id + skill.current_revision_id}
              dirty={editor.dirty || editor.busy}
              skill={skill}
              onChanged={setSkill}
            />
          )}
          <SkillDraftEditor
            key={skill?.current_revision_id ?? 'new'}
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

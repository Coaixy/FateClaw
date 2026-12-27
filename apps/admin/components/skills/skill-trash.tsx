'use client';

import { useEffect, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { admin, type AdminCustomSkillSummary } from '@/lib/admin-api';
import { formatSkillDate } from '@/lib/skill-storage';
import { useToast } from '@/lib/use-toast';
import { SidePanel } from '@/components/ui/workspace';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';

export function SkillTrash({
  onClose,
  onRestored,
}: {
  onClose: () => void;
  onRestored: () => void;
}) {
  const [items, setItems] = useState<AdminCustomSkillSummary[]>();
  const [busy, setBusy] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const { toast } = useToast();
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    admin
      .deletedSkills(controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setItems(rows);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : '未能读取回收站');
      });
    return () => controller.abort();
  }, [attempt]);
  async function restore(id: string) {
    if (busy) return;
    setBusy(id);
    setError('');
    try {
      await admin.restoreSkill(id);
      setItems((prev) => prev?.filter((row) => row.id !== id));
      onRestored();
      toast('success', '已恢复到解读技能，当前未启用');
    } catch (e) {
      setError(e instanceof Error ? e.message : '恢复失败，请重试');
    } finally {
      setBusy('');
    }
  }
  return (
    <SidePanel title="回收站" onClose={onClose}>
      {error && (
        <AdminAlert tone="error">
          {error}{' '}
          <button
            type="button"
            className="underline"
            onClick={() => setAttempt((n) => n + 1)}
          >
            刷新
          </button>
        </AdminAlert>
      )}
      {!items && !error && <AdminLoadingState />}
      {items &&
        (items.length === 0 ? (
          <div className="agent-empty">
            <Trash2 className="mx-auto mb-3" size={24} />
            回收站为空
          </div>
        ) : (
          <section className="desk-panel agent-list skill-trash">
            {items.map((skill) => (
              <article className="agent-row" key={skill.id}>
                <div className="agent-copy">
                  <h3>{skill.skill_name}</h3>
                  <small>
                    {skill.user_id
                      ? '原件 ' + skill.id.slice(0, 8)
                      : skill.import_scope
                        ? '线上公开'
                        : '站点技能'}{' '}
                    · {skill.storage.revision_count} 个版本
                  </small>
                  <small>
                    删除于 {formatSkillDate(skill.trashed_at ?? null)}
                  </small>
                </div>
                <button
                  type="button"
                  className="desk-button"
                  aria-label={'恢复 ' + skill.skill_name}
                  disabled={!!busy}
                  onClick={() => void restore(skill.id)}
                >
                  <RotateCcw size={15} />
                  {busy === skill.id ? '恢复中…' : '恢复'}
                </button>
              </article>
            ))}
          </section>
        ))}
    </SidePanel>
  );
}

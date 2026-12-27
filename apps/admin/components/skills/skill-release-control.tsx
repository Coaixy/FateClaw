'use client';

import { useState } from 'react';
import { Trash2, UploadCloud } from 'lucide-react';
import {
  admin,
  type AdminCustomSkill,
  type AdminCustomSkillSummary,
} from '@/lib/admin-api';
import { useToast } from '@/lib/use-toast';
import { useConfirm } from '@/lib/use-confirm';
import { SettingSwitch } from '@/components/ui/setting-switch';

export function SkillReleaseControl({
  skill,
  onChanged,
  onDeleted,
  dirty,
  disabled,
}: {
  skill: AdminCustomSkillSummary;
  onChanged: (skill: AdminCustomSkill) => void;
  onDeleted: () => void;
  dirty?: boolean;
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { confirm } = useConfirm();
  const { toast } = useToast();
  const published = skill.released_revision_id;
  const current = skill.storage.current_revision_id;
  const ready =
    !!current &&
    skill.storage.state === 'stored' &&
    skill.install_status === 'installed';
  async function remove() {
    if (busy || deleting || disabled) return;
    const accepted = await confirm({
      title: '删除解读技能',
      message:
        '将「' +
        skill.skill_name +
        '」移到回收站？' +
        (published ? '该技能会同时停用。' : '') +
        (dirty ? '未保存的修改会丢失。' : ''),
      variant: 'danger',
      confirmLabel: '删除',
    });
    if (!accepted) return;
    setDeleting(true);
    try {
      await admin.deleteSkill(skill.id, current);
      toast('success', '已移到回收站');
      onDeleted();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : '删除失败，请重试');
    } finally {
      setDeleting(false);
    }
  }
  async function change(revision: string | null) {
    if (busy || disabled) return;
    setBusy(true);
    try {
      if (
        revision &&
        skill.user_id &&
        !(await confirm({
          title: '启用历史技能',
          message: '「' + skill.skill_name + '」将用于全站对话。',
          confirmLabel: '启用',
        }))
      )
        return;
      onChanged(await admin.setSkillRelease(skill.id, revision));
      toast(
        'success',
        revision
          ? published
            ? '已应用新版本'
            : '已启用解读技能'
          : '已停用解读技能',
      );
    } catch (e) {
      toast('error', e instanceof Error ? e.message : '未能更新技能，请重试。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="desk-actions skill-controls">
      <button
        type="button"
        className="desk-button skill-delete"
        aria-label={'删除 ' + skill.skill_name}
        disabled={disabled || busy || deleting}
        onClick={() => void remove()}
      >
        <Trash2 size={15} />
        删除
      </button>
      {ready && published && published !== current && (
        <button
          className="desk-button"
          disabled={disabled || busy || deleting}
          type="button"
          onClick={() => void change(current)}
        >
          <UploadCloud size={15} />
          应用新版
        </button>
      )}
      <SettingSwitch
        label={skill.skill_name}
        busy={busy}
        checked={!!published}
        disabled={disabled || deleting || (!ready && !published)}
        onChange={(enabled) => void change(enabled ? current : null)}
      />
    </div>
  );
}

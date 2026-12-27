'use client';

import { useEffect, useRef, useState } from 'react';
import { FolderOpen, Save, FileText, Eye, Code2 } from 'lucide-react';
import { admin, type AdminCustomSkill } from '@/lib/admin-api';
import { toAdminDocumentHref } from '@/lib/admin-navigation';

import { useConfirm } from '@/lib/use-confirm';
import { MarkdownContent } from '@/components/chat/markdown-content';
import { Segments } from '@/components/ui/workspace';
import { AdminAlert } from '@/components/ui/admin-states';
export function SkillDraftEditor({
  skill,
  onSaved,
  onEditorState,
}: {
  skill?: AdminCustomSkill;
  onSaved?: (skill: AdminCustomSkill) => void;
  onEditorState?: (state: { busy: boolean; dirty: boolean }) => void;
}) {
  const [view, setView] = useState<'edit' | 'preview'>('edit');
  const { confirm } = useConfirm();
  const [name, setName] = useState(skill?.skill_name ?? '');
  const [files, setFiles] = useState(
    skill?.files?.length ? skill.files : [{ path: 'SKILL.md', content: '' }],
  );
  const [index, setIndex] = useState(
    Math.max(
      0,
      files.findIndex((f) => f.path === 'SKILL.md'),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const directory = useRef<HTMLInputElement>(null);
  const editing = skill?.user_id === null;
  const current = skill?.storage.current_revision_id;
  const dirty =
    name !== (skill?.skill_name ?? '') ||
    (skill
      ? files.length !== skill.files.length ||
        files.some(
          (file, i) =>
            file.path !== skill.files[i]?.path ||
            file.content !== skill.files[i]?.content,
        )
      : files.some((f) => !!f.content));
  useEffect(() => {
    onEditorState?.({ busy, dirty });
  }, [busy, dirty, onEditorState]);
  const leaving = useRef(false);
  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) {
      if (!leaving.current) e.preventDefault();
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const active = files[index];
  async function loadDirectory(selected: File[]) {
    if (!selected.length) return;
    setError('');
    setBusy(true);
    try {
      const bundle = await Promise.all(
        selected
          .filter(
            (f) =>
              !f.webkitRelativePath
                .split('/')
                .some((part) => part.startsWith('.')),
          )
          .map(async (f) => ({
            path: f.webkitRelativePath.split('/').slice(1).join('/'),
            content: new TextDecoder('utf-8', { fatal: true }).decode(
              await f.arrayBuffer(),
            ),
          })),
      );
      const main = bundle.findIndex((f) => f.path === 'SKILL.md');
      if (main < 0) throw new Error('请选择根目录包含 SKILL.md 的文件夹。');
      if (
        files.some((file) => file.content) &&
        !(await confirm({
          title: '导入文件夹',
          message: '用所选文件夹替换当前编辑区的内容？已保存的版本会保留。',
          confirmLabel: '替换',
        }))
      )
        return;
      setFiles(bundle);
      setIndex(main);
      if (!name) setName(selected[0].webkitRelativePath.split('/')[0]);
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法读取该文件夹。');
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (busy || !name.trim()) return;
    setError('');
    setBusy(true);
    try {
      if (editing && !current) throw new Error('请先重新加载当前修订。');
      const saved = await admin.saveSiteSkillDraft({
        name: name.trim(),
        files,
        existing:
          editing && current
            ? { id: skill.id, baseRevision: current }
            : undefined,
      });
      if (editing && onSaved) onSaved(saved);
      else {
        leaving.current = true;
        window.location.assign(
          toAdminDocumentHref(
            '/skills/detail?id=' + encodeURIComponent(saved.id),
          ),
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试。');
    } finally {
      setBusy(false);
    }
  }
  const main = files.find((file) => file.path === 'SKILL.md');
  return (
    <section className="desk-panel agent-editor">
      <header>
        <label className="agent-field">
          技能名称
          <input
            aria-label="技能名称"
            placeholder="例如，四柱格局解读"
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
          />
        </label>
        <div className="desk-actions">
          <button
            type="button"
            className="desk-button"
            disabled={busy}
            onClick={() => directory.current?.click()}
          >
            <FolderOpen size={16} />
            导入文件夹
          </button>
          <input
            hidden
            ref={directory}
            type="file"
            multiple
            {...{ webkitdirectory: '' }}
            onChange={(e) => {
              void loadDirectory(Array.from(e.target.files ?? []));
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="desk-button solid"
            disabled={!dirty || !name.trim() || !main?.content.trim() || busy}
            onClick={() => void save()}
          >
            <Save size={16} />
            {busy
              ? '保存中…'
              : skill && !editing
                ? '保存为站点副本'
                : '保存草稿'}
          </button>
        </div>
      </header>
      {error && <AdminAlert tone="error">{error}</AdminAlert>}
      <div className="agent-toolbar">
        <label className="agent-files">
          <FileText size={16} />
          <select
            aria-label="选择文件"
            value={index}
            onChange={(e) => setIndex(Number(e.target.value))}
          >
            {files.map((file, i) => (
              <option key={file.path} value={i}>
                {file.path}
              </option>
            ))}
          </select>
        </label>
        <Segments<'edit' | 'preview'>
          label="正文视图"
          options={[
            { id: 'edit', name: '编辑', icon: Code2 },
            { id: 'preview', name: '预览', icon: Eye },
          ]}
          value={view}
          onChange={setView}
        />
      </div>
      {view === 'edit' ? (
        <textarea
          aria-label="文件正文"
          className="agent-manuscript"
          placeholder="写下适用场景、解读方法和示例，或导入包含 SKILL.md 的文件夹。"
          disabled={busy}
          value={active.content}
          onChange={(e) =>
            setFiles(
              files.map((f, i) =>
                i === index ? { ...f, content: e.target.value } : f,
              ),
            )
          }
        />
      ) : (
        <div className="agent-manuscript">
          <MarkdownContent content={active.content} isBot />
        </div>
      )}
      <footer className="agent-toolbar desk-muted">
        <span>
          {files.length} 个文件 · 当前 {active.content.length.toLocaleString()}{' '}
          字
        </span>
        <span>
          {dirty
            ? '尚未保存'
            : skill?.user_id
              ? '编辑后另存，原件保留'
              : '保存后可单独启用或应用新版'}
        </span>
      </footer>
    </section>
  );
}

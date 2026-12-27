'use client';
import { useEffect, useState } from 'react';
import type { AgentProfile } from '@fateclaw/contracts/agent';
import {
  SlidersHorizontal,
  Feather,
  Compass,
  MessagesSquare,
  BookOpen,
  History,
  Save,
  Workflow,
  RotateCcw,
} from 'lucide-react';
import { adminRequest } from '@/lib/admin-api';
import { useToast } from '@/lib/use-toast';
import { PageHeading, SidePanel } from '@/components/ui/workspace';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';

const fields = [
  ['identity', '核心人格', Feather, '助手的身份与角色'],
  ['style', '回答风格', MessagesSquare, '语气、详略与组织方式'],
  ['instructions', '系统指令', Compass, '所有对话共同遵循的要求'],
  ['interpretation', '解读规范', BookOpen, '解读顺序、依据与流派取舍'],
  ['tools', '工具使用原则', Workflow, '何时排盘、查阅资料或追问'],
] as const;
type Version = { profile: AgentProfile; created: string };
type Data = { current: AgentProfile; history: Version[] };
export default function AgentPage() {
  const [data, setData] = useState<Data>();
  const [form, setForm] = useState<AgentProfile>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const { toast } = useToast();
  useEffect(() => {
    adminRequest<Data>('/api/admin/agent')
      .then((next) => {
        setData(next);
        setForm(next.current);
      })
      .catch((e) => setError(e.message));
  }, []);
  const changed = fields.filter(
    ([key]) => form?.[key] !== data?.current[key],
  ).length;
  useEffect(() => {
    if (!changed) return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [changed]);
  if (!form || !data)
    return error ? (
      <AdminAlert tone="error">{error}</AdminAlert>
    ) : (
      <AdminLoadingState />
    );
  const save = async () => {
    setBusy(true);
    try {
      const saved = await adminRequest<AgentProfile>('/api/admin/agent', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      setForm(saved);
      setData({
        current: saved,
        history: [
          { profile: saved, created: new Date().toISOString() },
          ...data.history,
        ].slice(0, 20),
      });
      toast('success', '已保存，从下一条消息开始生效');
    } catch (e) {
      toast('error', e instanceof Error ? e.message : '保存失败');
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="desk-stack">
      <PageHeading title="Agent 设置" icon={SlidersHorizontal}>
        <button
          className="desk-button"
          onClick={() => setHistory(true)}
          disabled={busy}
        >
          <History size={16} />
          版本记录
        </button>
        <button
          className="desk-button solid"
          disabled={
            !changed || busy || fields.some(([key]) => !form[key].trim())
          }
          onClick={save}
        >
          <Save size={16} />
          {busy ? '保存中' : '保存并应用'}
        </button>
      </PageHeading>
      <section className="desk-panel owner-card">
        <header className="agent-toolbar">
          <h2>守义的对话准则</h2>
          <span className="desk-muted">
            当前版本 V{data.current.revision} ·{' '}
            {changed ? changed + ' 项待保存' : '全站生效'}
          </span>
        </header>
        {fields.map(([key, label, Icon, caption]) => (
          <label key={key} className="owner-instruction">
            <span>
              <b>
                <Icon size={17} />
                {label}
              </b>
              <small>{caption}</small>
            </span>
            <textarea
              maxLength={4000}
              disabled={busy}
              rows={key === 'identity' ? 2 : 3}
              value={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            />
          </label>
        ))}
        {changed > 0 && (
          <button
            className="desk-button"
            disabled={busy}
            onClick={() => setForm(data.current)}
          >
            <RotateCcw size={15} />
            撤销未保存修改
          </button>
        )}
      </section>
      {history && (
        <SidePanel title="版本记录" onClose={() => setHistory(false)}>
          <div className="desk-stack">
            {data.history.map(({ profile, created }) => (
              <details key={profile.revision} className="desk-panel owner-card">
                <summary>
                  V{profile.revision} ·{' '}
                  {profile.revision === 1
                    ? '初始版本'
                    : new Date(created).toLocaleString('zh-CN')}
                </summary>
                {fields.map(([key, label]) => (
                  <div key={key} className="owner-version">
                    <b>{label}</b>
                    <p>{profile[key]}</p>
                  </div>
                ))}
                <button
                  className="desk-button"
                  onClick={() => {
                    setForm({ ...profile, revision: data.current.revision });
                    setHistory(false);
                  }}
                >
                  载入编辑
                </button>
              </details>
            ))}
          </div>
        </SidePanel>
      )}
    </main>
  );
}

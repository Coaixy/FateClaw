'use client';
import { CHART_TITLES } from '@fateclaw/contracts/agent';
import { useEffect, useState } from 'react';
import {
  SlidersHorizontal,
  BookOpenCheck,
  FileClock,
  RotateCcw,
  ArrowRight,
  LoaderCircle,
} from 'lucide-react';
import { admin, adminRequest, type AdminCustomSkill } from '@/lib/admin-api';
import { useToast } from '@/lib/use-toast';
import { useConfirm } from '@/lib/use-confirm';
import { SidePanel } from '@/components/ui/workspace';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';
import { formatSkillDate } from '@/lib/skill-storage';
type Routing = {
  scope: string;
  priority: number;
  revision: number;
  chart: string;
  aliases: string[];
  isDefault: boolean;
};
type Activity = Routing & {
  files: number;
  fileReads: number;
  opened: number;
  reads: {
    request_id: string;
    revision_id: string;
    path: string;
    operation: string;
    read_at: string;
  }[];
};
const routeLabels = {
  agent: 'Agent 选用',
  named: '指定流派',
  continued: '延续原盘',
  default: '站长默认',
  compatible: '按盘种匹配',
  none: '未匹配',
};
type Preview = {
  replay?: {
    profile: number;
    route: keyof typeof routeLabels;
    matched: string[];
    files: string[];
    attempts: number;
    boards: number;
    estimatedCoins: number;
  };
  text: string;
  usage: { inputTokens: number; outputTokens: number };
  truncated: boolean;
};
export function SkillOperations({
  skill,
  dirty,
  onChanged,
}: {
  skill: AdminCustomSkill;
  dirty: boolean;
  onChanged: (skill: AdminCustomSkill) => void;
}) {
  const [panel, setPanel] = useState<'routing' | 'preview' | 'activity'>();
  const [data, setData] = useState<Activity>();
  const [route, setRoute] = useState<Routing>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'quick' | 'replay'>('quick');
  const [question, setQuestion] = useState('');
  const [names, setNames] = useState('');
  const [reference, setReference] = useState('');
  const [result, setResult] = useState<Preview>();
  const { toast } = useToast();
  const { confirm } = useConfirm();
  const base = '/api/admin/skills/custom/' + encodeURIComponent(skill.id);
  const current = skill.storage.current_revision_id;
  useEffect(() => {
    let live = true;
    adminRequest<Activity>(base + '/activity')
      .then((row) => {
        if (live) {
          setData(row);
          setNames((row.aliases ?? []).join('、'));
          setRoute({
            chart: row.chart || '',
            aliases: row.aliases ?? [],
            isDefault: !!row.isDefault,
            scope: row.scope,
            priority: row.priority,
            revision: row.revision,
          });
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [base]);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy(false);
    }
  };
  const rollback = async (revision: string) => {
    if (
      !(await confirm({
        title: '恢复使用该版本',
        message: '新请求将使用此版本，当前草稿保留。',
        confirmLabel: '切换版本',
      }))
    )
      return;
    await run(async () => {
      await adminRequest(base + '/rollback', {
        method: 'POST',
        body: JSON.stringify({
          revision,
          expected: skill.released_revision_id,
        }),
      });
      onChanged(await admin.customSkill(skill.id));
      setPanel(undefined);
      toast('success', '已切换解读版本');
    });
  };
  return (
    <>
      <section className="desk-panel agent-row owner-actions">
        <div className="agent-copy">
          <h3>
            <SlidersHorizontal size={16} /> 调用设置
          </h3>
          <p>
            {data
              ? '优先级 ' +
                data.priority +
                ' · ' +
                (data.scope || '沿用技能描述')
              : '加载中'}
          </p>
        </div>
        <div className="agent-toolbar">
          <button className="desk-button" onClick={() => setPanel('routing')}>
            适用范围
          </button>
          <button className="desk-button" onClick={() => setPanel('activity')}>
            <FileClock size={15} />
            调用与版本
          </button>
          {!skill.user_id && (
            <button
              className="desk-button"
              disabled={dirty || !current}
              onClick={() => setPanel('preview')}
            >
              <BookOpenCheck size={15} />
              试读草稿
            </button>
          )}
        </div>
      </section>
      {error && !panel && <AdminAlert tone="error">{error}</AdminAlert>}
      {panel && (
        <SidePanel
          title={
            {
              routing: '适用范围',
              preview: '试读草稿',
              activity: '调用与版本',
            }[panel]
          }
          onClose={() => {
            if (!busy) {
              setPanel(undefined);
              if (data) setError('');
            }
          }}
        >
          <div className="desk-stack">
            <h3>{skill.skill_name}</h3>
            {error && <AdminAlert tone="error">{error}</AdminAlert>}
            {!data || !route ? (
              !error && <AdminLoadingState />
            ) : panel === 'routing' ? (
              <>
                <label className="desk-field">
                  适用盘种
                  <select
                    value={route.chart}
                    onChange={(e) =>
                      setRoute({
                        ...route,
                        chart: e.target.value,
                        isDefault:
                          e.target.value === route.chart && route.isDefault,
                      })
                    }
                  >
                    <option value="">由 Agent 根据名称和简介选择</option>
                    {Object.entries(CHART_TITLES).map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {route.chart && (
                  <label className="lf-route-preferred">
                    <input
                      type="checkbox"
                      checked={route.isDefault}
                      onChange={(e) =>
                        setRoute({ ...route, isDefault: e.target.checked })
                      }
                    />
                    <span>
                      设为该盘种的默认解读
                      <small>
                        替换原默认流派。用户点名其他流派时，按用户指定的方法解读。
                      </small>
                    </span>
                  </label>
                )}
                <label className="desk-field">
                  流派别名
                  <input
                    value={names}
                    placeholder="例如 李纯文、象断法"
                    onChange={(e) => setNames(e.target.value)}
                  />
                  <small className="desk-muted">
                    用顿号或逗号分隔，最多 12 个。别名会随技能目录提供给 Agent。
                  </small>
                </label>
                <label className="desk-field">
                  适合解读哪些问题
                  <textarea
                    placeholder="留空时使用技能描述"
                    value={route.scope}
                    maxLength={350}
                    rows={5}
                    onChange={(e) =>
                      setRoute({ ...route, scope: e.target.value })
                    }
                  />
                </label>
                <label className="agent-field">
                  优先级 · {route.priority}
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={route.priority}
                    onChange={(e) =>
                      setRoute({ ...route, priority: +e.target.value })
                    }
                  />
                </label>
                <p className="desk-muted">
                  同一领域内，数值越大越优先。用户指定流派时优先遵循用户的选择。
                </p>
                <button
                  className="desk-button solid"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      const next = await adminRequest<Routing>(
                        base + '/routing',
                        {
                          method: 'PUT',
                          body: JSON.stringify({
                            ...route,
                            aliases: names
                              .split(/[、,，]/)
                              .map((x) => x.trim())
                              .filter(Boolean),
                          }),
                        },
                      );
                      setData({ ...data, ...next });
                      setNames(next.aliases.join('、'));
                      setRoute(next);
                      setPanel(undefined);
                      toast('success', '调用设置已保存');
                    })
                  }
                >
                  保存设置
                </button>
              </>
            ) : panel === 'preview' ? (
              <>
                <div className="lf-preview-mode">
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={mode === 'quick'}
                    onClick={() => {
                      setMode('quick');
                      setResult(undefined);
                    }}
                  >
                    快速试读
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={mode === 'replay'}
                    onClick={() => {
                      setMode('replay');
                      setResult(undefined);
                    }}
                  >
                    对话回放
                  </button>
                </div>
                <p className="desk-muted">
                  {mode === 'quick'
                    ? '只读草稿的 SKILL.md 和一份可选资料，使用主节点回答。'
                    : '将草稿加入本次解读目录，查看 Agent 实际查阅的资料和排盘结果。试读使用独立对话，不写入个人记忆、盘面或账单。'}
                </p>
                {mode === 'quick' && (
                  <label className="agent-field">
                    参考资料
                    <select
                      disabled={busy}
                      value={reference}
                      onChange={(e) => {
                        setReference(e.target.value);
                        setResult(undefined);
                      }}
                    >
                      <option value="">仅读取入口</option>
                      {skill.files
                        .filter((x) => x.path !== 'SKILL.md')
                        .map((file) => (
                          <option key={file.path}>{file.path}</option>
                        ))}
                    </select>
                  </label>
                )}
                <label className="desk-field">
                  测试问题
                  <textarea
                    rows={5}
                    disabled={busy}
                    maxLength={4000}
                    value={question}
                    placeholder="输入问题或贴入已有盘面"
                    onChange={(e) => {
                      setQuestion(e.target.value);
                      setResult(undefined);
                    }}
                  />
                </label>
                <button
                  className="desk-button solid"
                  disabled={!question.trim() || busy || dirty}
                  onClick={() =>
                    run(async () => {
                      setResult(undefined);
                      setResult(
                        await adminRequest<Preview>(base + '/preview', {
                          method: 'POST',
                          body: JSON.stringify({
                            question,
                            revision: current,
                            mode,
                            reference:
                              mode === 'quick'
                                ? reference || undefined
                                : undefined,
                          }),
                        }),
                      );
                    })
                  }
                >
                  {busy ? (
                    <>
                      <LoaderCircle className="animate-spin" size={15} />
                      正在试读
                    </>
                  ) : (
                    <>
                      开始试读
                      <ArrowRight size={16} />
                    </>
                  )}
                </button>
                {result && (
                  <div className="desk-panel owner-card owner-version">
                    <b>{result.replay ? '对话回放结果' : '试读结果'}</b>
                    {result.replay && (
                      <>
                        <div className="lf-route-stats">
                          <span>
                            模型调用<b>{result.replay.attempts} 次</b>
                          </span>
                          <span>
                            盘面<b>{result.replay.boards} 张</b>
                          </span>
                          <span>
                            折合积分
                            <b>{result.replay.estimatedCoins.toFixed(2)}</b>
                          </span>
                        </div>
                        <small>
                          指令第 {result.replay.profile} 版 ·{' '}
                          {routeLabels[result.replay.route]}
                        </small>
                        <strong>
                          {result.replay.matched.join('、') ||
                            '本次未选择解读资料'}
                        </strong>
                        {result.replay.files.length > 0 && (
                          <details>
                            <summary>
                              查阅了 {result.replay.files.length} 份资料
                            </summary>
                            {result.replay.files.map((f) => (
                              <small key={f} className="block break-all">
                                {f}
                              </small>
                            ))}
                          </details>
                        )}
                      </>
                    )}
                    <p>{result.text}</p>
                    <small>
                      输入 {result.usage.inputTokens} · 输出{' '}
                      {result.usage.outputTokens} Token{' '}
                      {result.truncated ? ' · 仅使用资料前段' : ''}
                    </small>
                  </div>
                )}
              </>
            ) : (
              <>
                <b>发布与回退 · {skill.storage.revision_count} 版</b>
                <div className="lf-route-stats">
                  <span>
                    已索引文件<b>{data.files}</b>
                  </span>
                  <span>
                    近 30 天查阅<b>{data.opened} 轮</b>
                  </span>
                  <span>
                    文件查阅<b>{data.fileReads} 次</b>
                  </span>
                </div>
                {skill.revisions.map((item) => (
                  <div key={item.id} className="agent-toolbar">
                    <span>
                      {formatSkillDate(item.created_at)} · {item.id.slice(0, 8)}
                      <small className="desk-muted block">
                        {item.file_count} 个文件 ·{' '}
                        {item.content_length.toLocaleString()} 字
                        {item.id === current ? ' · 当前草稿' : ''}
                      </small>
                    </span>
                    {skill.released_revision_id === item.id
                      ? '使用中'
                      : skill.released_revision_id && (
                          <button
                            className="desk-button"
                            disabled={dirty || busy}
                            onClick={() => rollback(item.id)}
                          >
                            <RotateCcw size={15} />
                            使用此版
                          </button>
                        )}
                  </div>
                ))}
                <b>最近查阅</b>
                {data.reads.length === 0 ? (
                  <p className="desk-muted">暂无对话查阅这份资料。</p>
                ) : (
                  data.reads.map((item) => (
                    <div key={JSON.stringify(item)} className="owner-version">
                      <b>
                        {item.operation === 'read' ? '阅读' : '检索'} ·{' '}
                        {item.path}
                      </b>
                      <small>
                        {formatSkillDate(item.read_at)} ·{' '}
                        {item.revision_id.slice(0, 8)}
                      </small>
                      <small>{item.request_id}</small>
                    </div>
                  ))
                )}
              </>
            )}
          </div>
        </SidePanel>
      )}
    </>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Brain,
  BookOpen,
  CheckCircle2,
  CirclePause,
  Clock3,
  Gauge,
  ListRestart,
  Database,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { MemoryRuntimeStatusDto } from '@fateclaw/contracts/memory';
import { PageHeading } from '@/components/ui/workspace';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';
import { SettingSwitch } from '@/components/ui/setting-switch';
import {
  failureMessage,
  summarizeUsage,
} from '@/components/memory/memory-policy';
import { adminMemoryApi } from '@/lib/memory-api';
import { useToast } from '@/lib/use-toast';

const origins = [
  ['automatic', '自动提取', 'var(--jade-rich)'],
  ['manual', '手动录入', 'var(--gold)'],
  ['explicit', '对话中指定保存', 'var(--azure)'],
] as const;
function MemoryOrigins({ status }: { status: MemoryRuntimeStatusDto }) {
  const total = status.active_items;
  const counts = status.by_origin;
  let offset = 0;
  const segments = origins.map(([key, label, color]) => {
    const value = counts[key];
    const share = total ? (100 * value) / total : 0;
    const segment = { key, label, color, value, share, offset };
    offset += share;
    return segment;
  });
  return (
    <section className="desk-panel memory-origins">
      <header>
        <h2>
          <Database />
          记忆来源
        </h2>
        <span className="desk-muted">全站</span>
      </header>
      <div className="memory-distribution">
        <div className="origin-ring">
          <svg viewBox="0 0 112 112" aria-hidden="true">
            <circle
              cx="56"
              cy="56"
              r="48"
              stroke="var(--color-hairline-soft)"
            />
            {segments.map(
              ({ key, color, share, offset }) =>
                share > 0 && (
                  <circle
                    key={key}
                    cx="56"
                    cy="56"
                    r="48"
                    pathLength="100"
                    stroke={color}
                    strokeDasharray={share + ' ' + (100 - share)}
                    strokeDashoffset={-offset}
                  />
                ),
            )}
          </svg>
          <div>
            <strong>{total.toLocaleString()}</strong>
            <small>已保存</small>
          </div>
        </div>
        <dl>
          {segments.map(({ key, label, color, value }) => (
            <div key={key}>
              <dt>
                <i style={{ background: color }} />
                {label}
              </dt>
              <dd>{value.toLocaleString()} 条</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

export default function MemoryPage() {
  const [status, setStatus] = useState<MemoryRuntimeStatusDto>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const { toast } = useToast();
  const load = useCallback(async (signal?: AbortSignal) => {
    setBusy(true);
    setError('');
    try {
      const next = await adminMemoryApi.status(signal);
      if (!signal?.aborted) setStatus(next);
    } catch (e) {
      if (!signal?.aborted)
        setError(e instanceof Error ? e.message : '无法读取记忆状态');
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  useEffect(() => {
    if (busy || !status?.pending_jobs || !status.policy.enabled || error)
      return;
    const timer = setTimeout(() => void load(), 10000);
    return () => clearTimeout(timer);
  }, [status, busy, error, load]);
  async function update(enabled: boolean, id?: string) {
    if (!status || busy) return;
    setBusy(true);
    setError('');
    try {
      if (id) await adminMemoryApi.retryJob(id);
      else {
        const policy = await adminMemoryApi.savePolicy({
          enabled,
          revision: status.policy.revision,
        });
        setStatus({ ...status, policy });
      }
      toast(
        'success',
        id ? '已重新安排整理' : enabled ? '已开启长期记忆' : '已暂停长期记忆',
      );
      await load();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : '更新失败，请重试');
      await load();
    }
  }
  const enabled = !!status?.policy.enabled;
  const usage = summarizeUsage(status?.usage_today ?? []);
  const failed = status?.recent_jobs.filter((j) => j.state === 'failed') ?? [];
  return (
    <div className="desk-stack">
      <PageHeading icon={Brain} title="长期记忆" onRefresh={load} busy={busy} />
      {error && <AdminAlert tone="error">{error}</AdminAlert>}
      {!status && busy && <AdminLoadingState />}
      {status && (
        <>
          <section className="desk-panel agent-row memory-main">
            <i className="agent-stamp" data-muted={!enabled}>
              <Sparkles />
            </i>
            <div className="agent-copy">
              <h3>
                跨对话记忆{' '}
                <span className="agent-state" data-on={enabled}>
                  {enabled ? '已开启' : '已暂停'}
                </span>
              </h3>
            </div>
            <SettingSwitch
              label="跨对话记忆"
              checked={enabled}
              disabled={busy}
              onChange={(v) => void update(v)}
            />
          </section>
          {status.quality && (
            <section className="desk-panel owner-card">
              <h2>
                <BookOpen size={17} />
                记忆内容与使用
              </h2>
              <div className="owner-metrics">
                {[
                  ['个人资料', status.quality.profile],
                  ['长期偏好', status.quality.preference],
                  ['经历与决定', status.quality.experience],
                  ['近 30 天召回', status.quality.recalled],
                  ['近 30 天被更新', status.quality.corrected],
                  ['近 30 天已忘记', status.quality.forgotten],
                  ['近 30 天自动新增', status.quality.acquired ?? 0],
                  ['提取次数', status.quality.attempts ?? 0],
                  [
                    '每条新增用量',
                    status.quality.acquired
                      ? Math.round(
                          (status.quality.tokens ?? 0) /
                            status.quality.acquired,
                        ).toLocaleString() + ' Token'
                      : '—',
                  ],
                ].map(([label, value]) => (
                  <div key={label}>
                    <span>{label}</span>
                    <strong>{value}</strong>
                  </div>
                ))}
              </div>
              <p className="desk-muted">
                新增统计近 30 天内仍有效的自动记忆。用量只计供应商已确认的
                Token，召回表示资料曾被取出。
              </p>
            </section>
          )}
          <div className="agent-pair">
            <MemoryOrigins status={status} />
            <section className="desk-panel memory-usage">
              <header>
                <h2>
                  <Gauge />
                  今日整理用量
                </h2>
                <span className="desk-muted">UTC</span>
              </header>
              <div className="agent-number">
                {usage.tokens.toLocaleString()} <small>Token</small>
              </div>
              <div className="agent-meter" aria-hidden>
                {!!usage.tokens && (
                  <>
                    <span style={{ width: usage.inputShare + '%' }} />
                    <span style={{ width: 100 - usage.inputShare + '%' }} />
                  </>
                )}
              </div>
              <div className="agent-key">
                <span>
                  输入 <b>{usage.input.toLocaleString()}</b>
                </span>
                <span>
                  输出 <b>{usage.output.toLocaleString()}</b>
                </span>
              </div>
              <dl className="agent-facts">
                <div>
                  <dt>模型调用</dt>
                  <dd>{usage.calls.toLocaleString()} 次</dd>
                </div>
                <div>
                  <dt>平均每次</dt>
                  <dd>
                    {usage.calls
                      ? Math.round(
                          usage.tokens / usage.calls,
                        ).toLocaleString() + ' Token'
                      : '—'}
                  </dd>
                </div>
              </dl>
            </section>
          </div>
          <section className="desk-panel agent-list">
            <header>
              <h2>
                <ListRestart />
                整理进度
              </h2>
              <span className="desk-muted">
                {status.pending_jobs} 项待处理 · {status.failed_jobs} 项失败
              </span>
            </header>
            {!failed.length ? (
              <div className="memory-line">
                {!enabled ? (
                  <CirclePause />
                ) : status.pending_jobs ? (
                  <Clock3 />
                ) : (
                  <CheckCircle2 />
                )}
                {!enabled
                  ? '整理已暂停'
                  : status.pending_jobs
                    ? '正在处理'
                    : '队列为空'}
              </div>
            ) : (
              failed.map((job) => (
                <article key={job.id} className="agent-row">
                  <div className="agent-copy">
                    <h3>
                      {job.kind === 'backfill' ? '整理历史对话' : '整理新对话'}
                    </h3>
                    <p>{failureMessage(job)}</p>
                    <small>
                      {new Date(job.updated_at).toLocaleString('zh-CN')}
                    </small>
                  </div>
                  <button
                    className="desk-button"
                    disabled={busy || !enabled}
                    onClick={() => void update(enabled, job.id)}
                  >
                    <RefreshCw size={14} />
                    重试
                  </button>
                </article>
              ))
            )}
          </section>
        </>
      )}
    </div>
  );
}

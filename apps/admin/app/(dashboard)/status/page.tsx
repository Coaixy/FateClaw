'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Cpu,
  ChartBar,
  Clock3,
  Layers3,
  MessageSquareText,
  RadioTower,
  Users,
} from 'lucide-react';

import {
  admin,
  type AdminRuntimeStatus,
  type AdminStatusStats,
} from '@/lib/admin-api';
import { Figures, PageHeading } from '@/components/ui/workspace';
import { useToast } from '@/lib/use-toast';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';

const fmt = (n: number) => n.toLocaleString('zh-CN');
function TokenUsagePanel({ stats }: { stats: AdminStatusStats }) {
  const days = [...stats.token_usage_series].sort((a, b) =>
    b.date.localeCompare(a.date),
  );
  const max = Math.max(1, ...days.map((day) => day.total_tokens));
  const total = days.reduce((sum, d) => sum + d.total_tokens, 0);
  return (
    <section className="desk-panel consumption">
      <header>
        <h2>
          <ChartBar />
          近七日用量
        </h2>
        <span>
          共 <b>{fmt(total)}</b> Token
        </span>
      </header>
      <div className="daily-table" role="table" aria-label="近七日 Token 用量">
        <div role="row" className="daily-head">
          <span role="columnheader">日期</span>
          <span role="columnheader">每日用量</span>
          <span role="columnheader">
            <i />
            输入
          </span>
          <span role="columnheader">
            <i />
            输出
          </span>
          <span role="columnheader">总计</span>
        </div>
        {days.map((d) => (
          <div key={d.date} role="row">
            <time role="cell" dateTime={d.date} title={d.date}>
              {d.date.slice(5).replace('-', ' / ')}
            </time>
            <span
              role="cell"
              className="daily-track"
              aria-label={
                '为近七日峰值的 ' +
                ((100 * d.total_tokens) / max).toFixed(1) +
                '%'
              }
            >
              <i style={{ width: (100 * d.input_tokens) / max + '%' }} />
              <i style={{ width: (100 * d.output_tokens) / max + '%' }} />
            </span>
            <span role="cell">{fmt(d.input_tokens)}</span>
            <span role="cell">{fmt(d.output_tokens)}</span>
            <b role="cell">{fmt(d.total_tokens)}</b>
          </div>
        ))}
      </div>
    </section>
  );
}
const seconds = (ms: number | null) =>
  ms == null
    ? '—'
    : ms < 1000
      ? Math.round(ms) + ' ms'
      : (ms / 1000).toFixed(1) + ' 秒';
function RuntimeInfraPanel({ runtime: r }: { runtime: AdminRuntimeStatus }) {
  return (
    <section className="desk-panel consumption">
      <header>
        <h2>
          <Cpu />
          对话执行
        </h2>
        <span>
          {r.uptime === null ? '执行服务离线' : '执行服务在线'} · {r.running} /{' '}
          {r.limit} 轮进行中
        </span>
      </header>
      <div className="lf-runtime-strip">
        <span>
          排队中<b>{r.queued} 轮</b>
          <small>
            {r.queued ? '最长等待 ' + r.oldest + ' 秒' : '目前无人等待'}
          </small>
        </span>
        <span>
          等待交付<b>{r.delivering} 轮</b>
          <small>{r.unsettled} 笔待结算</small>
        </span>
        <span>
          首段正文<b>{seconds(r.firstAnswer)}</b>
          <small>
            {r.firstAnswerP95 == null
              ? '暂无正文记录'
              : '95% 在 ' + seconds(r.firstAnswerP95) + ' 内'}
          </small>
        </span>
        <span>
          完成耗时<b>{seconds(r.totalTime)}</b>
          <small>
            {r.totalTimeP95 == null
              ? '暂无完成记录'
              : '95% 在 ' + seconds(r.totalTimeP95) + ' 内'}
          </small>
        </span>
      </div>
      {r.interrupted > 0 && (
        <a className="desk-button" href="/logs/?result=interrupted">
          有 {r.interrupted} 轮中断，查看原因
        </a>
      )}
      <div className="desk-stack">
        {r.nodes.map((node) => (
          <div className="lf-runtime-node" key={node.id}>
            <div>
              <strong>{node.name}</strong>
              <small>
                {
                  { normal: '可用', disabled: '停用', paused: '冷却中' }[
                    node.status
                  ]
                }
              </small>
            </div>
            <span>
              正在调用 <b>{node.active}</b>
            </span>
            <span>
              首响 <b>{seconds(node.firstResponse)}</b>
            </span>
            <span>
              共 <b>{node.calls}</b> 次 · 失败 <b>{node.failed}</b> 次
              {node.limited > 0 && <small>其中 {node.limited} 次限流</small>}
              {node.pending > 0 && <small>{node.pending} 次用量待核对</small>}
            </span>
          </div>
        ))}
      </div>
      <p className="desk-muted">
        近 24 小时完成 {r.completed} 轮，排队中位耗时 {seconds(r.queueTime)}
        。首段正文和完成耗时统计成功回复，中位数下方展示 95% 的回复所需时间。
      </p>
    </section>
  );
}

/**
 * 渲染管理后台完整运行状态页。
 *
 * @returns 全站运行指标、处理队列和 Token 趋势视图。
 */
export default function AdminStatusPage() {
  const { toast } = useToast();
  const [stats, setStats] = useState<AdminStatusStats | null>(null);
  const [runtime, setRuntime] = useState<AdminRuntimeStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  // 区分首屏加载与手动刷新：仅手动刷新才弹 toast，避免首屏自动加载打扰
  const manualRefreshRef = useRef(false);

  const fetchStats = useCallback(async () => {
    setRefreshing(true);
    setError('');
    try {
      // 并行拉取业务统计与运行时基础设施快照；后者失败不阻塞前者展示。
      const [statsResult, runtimeResult] = await Promise.allSettled([
        admin.status(),
        admin.runtimeStatus(),
      ]);
      if (statsResult.status === 'rejected') throw statsResult.reason;
      setStats(statsResult.value);
      setRuntime(
        runtimeResult.status === 'fulfilled' ? runtimeResult.value : null,
      );
      setUpdatedAt(new Date());
      if (manualRefreshRef.current) toast('success', '运行状态已刷新');
    } catch (err) {
      const message = err instanceof Error ? err.message : '加载失败';
      setError(message);
      if (manualRefreshRef.current) toast('error', `刷新失败：${message}`);
    } finally {
      manualRefreshRef.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, [toast]);

  useEffect(() => {
    void fetchStats();
  }, [fetchStats]);

  // 手动刷新：标记后复用 fetchStats，成功/失败都给 toast
  const handleManualRefresh = useCallback(() => {
    manualRefreshRef.current = true;
    void fetchStats();
  }, [fetchStats]);

  if (loading) {
    return <AdminLoadingState />;
  }

  if (error) {
    return (
      <div className="space-y-3 py-20">
        <AdminAlert tone="error">{error}</AdminAlert>
        <div className="text-center">
          <button
            onClick={handleManualRefresh}
            className="cursor-pointer text-[13px] text-muted hover:text-ink"
          >
            重试
          </button>
        </div>
      </div>
    );
  }

  if (!stats) return null;

  return (
    <div className="desk-stack">
      <PageHeading
        title="运行状态"
        icon={RadioTower}
        onRefresh={handleManualRefresh}
        busy={refreshing}
      >
        {updatedAt && (
          <span className="desk-date">
            <Clock3 size={15} />
            更新于 {updatedAt.toLocaleTimeString('zh-CN', { hour12: false })}
          </span>
        )}
      </PageHeading>
      <Figures
        items={[
          {
            icon: MessageSquareText,
            label: '今日对话',
            value: fmt(stats.today_messages),
            sub: '全站请求数',
          },
          {
            icon: Activity,
            label: '正在处理',
            value: fmt(stats.processing_sessions),
            sub: '实时会话数',
          },
          {
            icon: Users,
            label: '注册用户',
            value: fmt(stats.registered_users),
            sub: '累计用户数',
          },
          {
            icon: Layers3,
            label: '今日 Token',
            value: fmt(stats.today_total_tokens),
            sub: '输入与输出合计',
          },
        ]}
      />
      {runtime && <RuntimeInfraPanel runtime={runtime} />}
      <TokenUsagePanel stats={stats} />
    </div>
  );
}

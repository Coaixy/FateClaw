'use client';
import { CHART_TITLES } from '@fateclaw/contracts/agent';
import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { adminLogs, type ConversationLogSummary } from '@/lib/admin-api';
import {
  ChevronDown,
  ScrollText,
  MessagesSquare,
  CircleCheck,
  CircleAlert,
  CirclePause,
  CircleHelp,
  Clock3,
} from 'lucide-react';
import { PageHeading } from '@/components/ui/workspace';
import {
  AdminAlert,
  AdminEmptyState,
  AdminLoadingState,
  AdminPagination,
} from '@/components/ui/admin-states';
import { AdminCopyButton } from '@/components/ui/admin-controls';
import { AdminSearchInput } from '@/components/ui/admin-search';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import {
  formatTime,
  attemptLabel,
  tokenLabel,
  logPreview,
  chargeLabel,
  durationLabel,
} from './log-utils';

const AdminSessionDetailModal = dynamic(
  () =>
    import('@/components/chat/admin-session-detail-modal').then(
      (m) => m.AdminSessionDetailModal,
    ),
  { ssr: false },
);
const LOG_PAGE_SIZE = 20;

function readInitialLogsQuery(name: string) {
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.search).get(name) || '';
}

const outcomes = {
  answered: '已回复',
  failed: '回复失败',
  interrupted: '已中断',
  undelivered: '未送达',
  unknown: '结果未知',
};

function LogCard({ summary: log }: { summary: ConversationLogSummary }) {
  const [expanded, setExpanded] = useState(false);
  const [view, setView] = useState(false);
  const question = logPreview(log.question, 96);
  const answer = logPreview(log.reply, 240);
  const status = outcomes[log.outcome] ?? outcomes.unknown;
  const StatusIcon =
    {
      answered: CircleCheck,
      failed: CircleAlert,
      interrupted: CirclePause,
      undelivered: CircleAlert,
      unknown: CircleHelp,
    }[log.outcome] ?? CircleHelp;
  const actor = log.phone_suffix
    ? '尾号 ' + log.phone_suffix
    : log.account_id.startsWith('web:')
      ? '站内用户'
      : '其他账号';
  const amount = chargeLabel(log);
  const duration = durationLabel(log.duration_ms);
  const title = CHART_TITLES[log.chart as keyof typeof CHART_TITLES];
  const description = [
    log.reason === 'user_stop'
      ? '用户停止了回复'
      : log.outcome === 'interrupted'
        ? '对话中断'
        : log.outcome === 'failed'
          ? (
              {
                withdrawn: '资料已撤回',
                budget: '超出可用额度',
                invalid_chart: '起盘未完成',
                invalid_output: '回复格式异常',
                timeout: '等待超时',
              } as Record<string, string>
            )[log.reason ?? ''] || '回复失败'
          : log.outcome === 'answered'
            ? log.questions
              ? '等待补充信息'
              : title
                ? title + '解读完成'
                : '已回复'
            : status,
    log.boards ? '生成 ' + log.boards + ' 张盘' : '',
    log.techniques?.length
      ? '查阅' + log.techniques.map((x) => '《' + x + '》').join('、')
      : '',
    log.attempts?.some((x) => !x.known) ? '上游用量待核对' : '',
  ]
    .filter(Boolean)
    .join('，');
  return (
    <article className="desk-log">
      <button
        type="button"
        className="log-row"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="log-outcome" data-outcome={log.outcome}>
          <StatusIcon size={15} aria-hidden />
          {status}
        </span>
        <span className="log-subject">
          <strong title={description}>{description}</strong>
          <small>
            {actor}
            {question ? ' · ' + question : ''}
          </small>
        </span>
        <span className="log-usage">
          <Clock3
            size={13}
            aria-hidden
            className="inline-block mr-1.5 align-[-2px]"
          />
          {duration}
          <small>
            {log.usage?.totalTokens != null
              ? tokenLabel(log.usage.totalTokens) + ' Token'
              : '用量未知'}
          </small>
        </span>
        <span className="log-amount">{amount}</span>
        <time
          dateTime={log.created_at}
          title={new Date(log.created_at).toLocaleString('zh-CN')}
        >
          {formatTime(log.created_at)}
        </time>
        <ChevronDown size={16} className="log-toggle" aria-hidden />
      </button>
      {expanded && (
        <div className="log-detail">
          <div className="log-reading">
            <div>
              <h3>提问</h3>
              <p>{question || '未保留提问内容'}</p>
            </div>
            <div>
              <h3>{log.outcome === 'failed' ? '失败说明' : '回复摘要'}</h3>
              <p>{answer || '暂无可展示的回复'}</p>
            </div>
          </div>
          <div className="log-facts">
            <span>{log.model || '模型未记录'}</span>
            {log.usage?.promptTokens != null && (
              <span>输入 {log.usage.promptTokens.toLocaleString()} Token</span>
            )}
            {log.usage?.completionTokens != null && (
              <span>
                输出 {log.usage.completionTokens.toLocaleString()} Token
              </span>
            )}
            {log.tool_call_count > 0 && (
              <span>使用工具 {log.tool_call_count} 次</span>
            )}
          </div>
          <div className="log-facts">
            {log.site_release && (
              <span className="break-all">联合版本 {log.site_release}</span>
            )}
            {log.publication && (
              <span className="break-all">发布记录 {log.publication}</span>
            )}
            {log.profile_revision && (
              <span>指令第 {log.profile_revision} 版</span>
            )}
            {log.queue_ms != null && <span>等待 {log.queue_ms} ms</span>}
            {log.first_answer_ms != null && (
              <span>首段正文 {durationLabel(log.first_answer_ms)}</span>
            )}
            {!!log.reads && <span>查阅 {log.reads} 份资料</span>}
          </div>
          {!!log.attempts?.length && (
            <div className="lf-log-attempts">
              {log.attempts.map((attempt, index) => (
                <div key={index}>
                  <b>
                    {index + 1} · {attempt.node}
                  </b>
                  <span>{attemptLabel(attempt.status, attempt.failure)}</span>
                  <span>
                    首响{' '}
                    {attempt.firstMs == null
                      ? '—'
                      : durationLabel(attempt.firstMs)}
                  </span>
                  <span>
                    耗时{' '}
                    {attempt.durationMs == null
                      ? '—'
                      : durationLabel(attempt.durationMs)}
                  </span>
                  <span>
                    {attempt.known
                      ? tokenLabel(attempt.tokens) + ' Token'
                      : '用量待核对'}
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="log-foot">
            <div className="desk-log-ids">
              <AdminCopyButton label="复制账号 ID" text={log.account_id} />
              <AdminCopyButton label="复制请求 ID" text={log.request_id} />
            </div>
            {log.session_id && (
              <button
                type="button"
                className="desk-button"
                onClick={() => setView(true)}
              >
                <MessagesSquare size={15} />
                查看对话
              </button>
            )}
          </div>
        </div>
      )}
      {view && log.session_id && (
        <AdminSessionDetailModal
          sessionId={log.session_id}
          onClose={() => setView(false)}
        />
      )}
    </article>
  );
}

export default function AdminLogsPage() {
  const [query, setQuery] = useState(
    () =>
      readInitialLogsQuery('q') ||
      readInitialLogsQuery('request_id') ||
      readInitialLogsQuery('account_id') ||
      readInitialLogsQuery('user_id'),
  );
  const [source, setSource] = useState(() =>
    ['text', 'tools', 'waived'].includes(readInitialLogsQuery('source'))
      ? readInitialLogsQuery('source')
      : '',
  );
  const [period, setPeriod] = useState(() =>
    ['1', '7', '30'].includes(readInitialLogsQuery('period'))
      ? readInitialLogsQuery('period')
      : '',
  );
  const [filters, setFilters] = useState(() => ({
    result: readInitialLogsQuery('result'),
    charge: readInitialLogsQuery('charge'),
    chart: readInitialLogsQuery('chart'),
    minMs: readInitialLogsQuery('minMs'),
  }));
  const [page, setPage] = useState(0);
  const [refresh, reload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rows, setRows] = useState<ConversationLogSummary[]>([]);
  const q = useDebouncedValue(query.trim());
  useEffect(() => {
    let current = true;
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (source) params.set('source', source);
    if (period) params.set('period', period);
    for (const [field, value] of Object.entries(filters))
      if (value) params.set(field, value);
    window.history.replaceState(
      null,
      '',
      location.pathname + (params.size ? '?' + params : ''),
    );
    setLoading(true);
    setError('');
    const since = period
      ? new Date(Date.now() - Number(period) * 86400000).toISOString()
      : undefined;
    adminLogs
      .list({
        ...filters,
        q,
        source,
        since,
        offset: page * LOG_PAGE_SIZE,
        limit: LOG_PAGE_SIZE + 1,
      })
      .then((data) => {
        if (current) setRows(data);
      })
      .catch((err) => {
        if (current) setError(err.message);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [page, q, source, period, filters, refresh]);
  return (
    <div className="desk-stack">
      <PageHeading
        title="全局日志"
        icon={ScrollText}
        onRefresh={() => reload((r) => r + 1)}
        busy={loading}
      />
      <section className="desk-panel">
        <div className="desk-bar lf-log-bar">
          <AdminSearchInput
            aria-label="搜索日志"
            placeholder="搜索用户 ID、请求 ID、模型或供应商"
            value={query}
            onValueChange={(v) => {
              setQuery(v);
              setPage(0);
            }}
            maxLength={256}
          />
          <select
            value={source}
            aria-label="日志类型"
            onChange={(e) => {
              setSource(e.target.value);
              setPage(0);
            }}
          >
            <option value="">全部请求</option>
            <option value="tools">有工具调用</option>
            <option value="text">无工具调用</option>
            <option value="waived">已免扣费</option>
          </select>
          <select
            value={period}
            aria-label="时间范围"
            onChange={(e) => {
              setPeriod(e.target.value);
              setPage(0);
            }}
          >
            <option value="">全部时间</option>
            <option value="1">近 24 小时</option>
            <option value="7">近 7 天</option>
            <option value="30">近 30 天</option>
          </select>
          {(
            [
              [
                'result',
                '全部结果',
                {
                  success: '已回复',
                  user_stop: '用户停止',
                  interrupted: '系统中断',
                  failed: '回复失败',
                },
              ],
              [
                'charge',
                '全部结算',
                { charged: '已结算', pending: '待结算', review: '用量待核对' },
              ],
              ['chart', '全部盘种', CHART_TITLES],
              [
                'minMs',
                '所有耗时',
                {
                  '5000': '超过 5 秒',
                  '15000': '超过 15 秒',
                  '60000': '超过 1 分钟',
                },
              ],
            ] as const
          ).map(([field, label, choices]) => (
            <select
              key={field}
              aria-label={label}
              value={filters[field]}
              onChange={(e) => {
                setFilters({ ...filters, [field]: e.target.value });
                setPage(0);
              }}
            >
              <option value="">{label}</option>
              {Object.entries(choices).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          ))}
          {(query ||
            source ||
            period ||
            Object.values(filters).some(Boolean)) && (
            <button
              className="desk-clear"
              onClick={() => {
                setQuery('');
                setPeriod('');
                setFilters({ result: '', charge: '', chart: '', minMs: '' });
                setSource('');
                setPage(0);
              }}
            >
              重置
            </button>
          )}
        </div>
        {loading ? (
          <AdminLoadingState label="加载日志" />
        ) : error ? (
          <AdminAlert tone="error">{error}</AdminAlert>
        ) : (
          <>
            <div className="log-row desk-columns">
              <span>结果</span>
              <span>对话摘要 / 用户</span>
              <span>耗时 / 用量</span>
              <span>计费</span>
              <span>时间</span>
            </div>
            {rows.length ? (
              rows
                .slice(0, LOG_PAGE_SIZE)
                .map((r) => <LogCard key={r.id} summary={r} />)
            ) : (
              <AdminEmptyState icon={ScrollText} title="无匹配日志" />
            )}
          </>
        )}
        {(!!page || rows.length > LOG_PAGE_SIZE) && (
          <div className="desk-page">
            <AdminPagination
              rangeLabel={'第 ' + (page + 1) + ' 页'}
              pageLabel={String(page + 1)}
              disabled={loading}
              canPrevious={page > 0}
              canNext={rows.length > LOG_PAGE_SIZE}
              onPrevious={() => setPage((p) => p - 1)}
              onNext={() => setPage((p) => p + 1)}
            />
          </div>
        )}
      </section>
    </div>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bot,
  Calculator,
  PencilLine,
  Coins,
  GitFork,
  Network,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import {
  admin,
  formatAdminErrorMessage,
  type AdminSystemConfigOverview,
} from '@/lib/admin-api';
import { PageHeading, SidePanel } from '@/components/ui/workspace';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';
import { useToast } from '@/lib/use-toast';
import { ModelEditor } from './model-editor';
import {
  allocation,
  estimateCharge,
  levels,
  protocols,
  statusLabel,
} from './model-settings';

const colors = [
  'var(--jade-rich)',
  'var(--gold)',
  'var(--azure)',
  'var(--clay)',
  'var(--jade-light)',
];
function CalculatorPanel({
  settings,
  onClose,
}: {
  settings: AdminSystemConfigOverview;
  onClose: () => void;
}) {
  const [input, setInput] = useState('10000');
  const [output, setOutput] = useState('2000');
  const valid = [input, output].every(
    (value) =>
      value !== '' &&
      Number.isSafeInteger(+value) &&
      +value >= 0 &&
      +value <= 1e9,
  );
  return (
    <SidePanel title="费用试算" onClose={onClose}>
      <section className="desk-stack">
        <label className="agent-field">
          输入 Token
          <input
            type="number"
            min={0}
            max={1e9}
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </label>
        <label className="agent-field">
          输出 Token
          <input
            type="number"
            min={0}
            max={1e9}
            value={output}
            onChange={(e) => setOutput(e.target.value)}
          />
        </label>
        <div className="desk-panel agent-price" aria-live="polite">
          <p className="desk-muted">预计消耗</p>
          <div className="agent-number">
            {valid
              ? estimateCharge(settings.model, +input, +output).toLocaleString(
                  'zh-CN',
                  { minimumFractionDigits: 2, maximumFractionDigits: 2 },
                )
              : '—'}{' '}
            <small>积分</small>
          </div>
          {!valid && (
            <p className="desk-muted">请填写 0 至 10 亿之间的整数。</p>
          )}
        </div>
      </section>
    </SidePanel>
  );
}
export function ModelPoolConfigPanel() {
  const [settings, setSettings] = useState<AdminSystemConfigOverview>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState<'pool' | 'calculate' | number | null>(
    null,
  );
  const { toast } = useToast();
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setSettings(await admin.systemConfig());
    } catch (e) {
      setError(formatAdminErrorMessage(e, '加载对话模型失败'));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const nodes = settings?.nodes ?? [];
  const enabled = nodes.filter((n) => n.enabled);
  const available = nodes.filter((n) => statusLabel(n) === '可用');
  const shares = allocation(nodes);
  const close = () => setEditor(null);
  return (
    <div className="desk-stack">
      <PageHeading title="对话模型" icon={Bot} onRefresh={load} busy={loading}>
        {settings && (
          <button
            className="desk-button"
            disabled={loading || !nodes.length}
            onClick={() => setEditor('pool')}
          >
            <SlidersHorizontal size={16} />
            对话与计费
          </button>
        )}
      </PageHeading>
      {error && <AdminAlert tone="error">{error}</AdminAlert>}
      {loading && !settings ? (
        <AdminLoadingState />
      ) : (
        settings && (
          <>
            <div className="agent-pair">
              <section className="desk-panel model-profile">
                <header>
                  <h2>
                    <Bot />
                    默认服务
                  </h2>
                  <span
                    className="agent-state"
                    data-on={settings.enabled && !!available.length}
                  >
                    {!settings.enabled
                      ? '已暂停'
                      : available.length
                        ? '运行中'
                        : '暂无可用节点'}
                  </span>
                </header>
                <p className="model-name">{settings.model.display_name}</p>
                <div className="model-pills">
                  <span>思考强度 · {levels[settings.thinking_level]}</span>
                  <span>{enabled.length} 个节点已启用</span>
                </div>
                <p className="desk-muted">
                  {available.length} / {nodes.length} 个节点可用
                </p>
              </section>
              <section className="desk-panel agent-price">
                <header>
                  <h2>
                    <Coins />
                    计量单价
                  </h2>
                  <button
                    className="desk-button"
                    disabled={!nodes.length}
                    onClick={() => setEditor('calculate')}
                  >
                    <Calculator size={15} />
                    费用试算
                  </button>
                </header>
                <div className="model-rates">
                  {[
                    settings.model.input_token_price_per_million_coins,
                    settings.model.output_token_price_per_million_coins,
                  ].map((v, i) => (
                    <div key={i}>
                      <span>
                        {i ? <ArrowUpRight /> : <ArrowDownLeft />}
                        {i ? '输出' : '输入'}
                      </span>
                      <div className="agent-number">
                        {v > 0 ? v.toLocaleString() : '未设置'}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="desk-muted">积分 / 百万 Token</p>
              </section>
            </div>
            <section className="desk-panel agent-list model-list">
              <header>
                <h2>
                  <Network />
                  模型节点
                </h2>
                <button
                  type="button"
                  className="desk-button solid"
                  disabled={loading || nodes.length >= 20}
                  onClick={() => setEditor(nodes.length)}
                >
                  <Plus size={16} />
                  新建模型
                </button>
              </header>
              {!nodes.length && (
                <p className="desk-muted">
                  请先新建模型并设置输入、输出单价，保存后即可开放对话服务。
                </p>
              )}
              <div className="model-bar">
                <div className="agent-toolbar">
                  <span>
                    <GitFork size={15} />
                    请求分配
                  </span>
                  <small>按启用节点的权重计算</small>
                </div>
                <div className="agent-meter" aria-label="请求分配">
                  {shares.map(
                    (v, i) =>
                      v > 0 && (
                        <span
                          key={nodes[i].id}
                          title={
                            nodes[i].display_name + ' · ' + v.toFixed(1) + '%'
                          }
                          style={{
                            width: v + '%',
                            background: colors[i % colors.length],
                          }}
                        />
                      ),
                  )}
                </div>
              </div>
              {nodes.map((n, i) => (
                <button
                  key={n.id}
                  type="button"
                  className="model-row"
                  aria-label={'编辑模型 ' + n.display_name}
                  disabled={loading}
                  onClick={() => setEditor(i)}
                >
                  <i
                    style={{
                      background: shares[i]
                        ? colors[i % colors.length]
                        : 'var(--color-muted-soft)',
                    }}
                  />
                  <div className="agent-copy">
                    <h3>
                      {n.display_name}
                      {n.is_primary && (
                        <span className="agent-tag">主节点</span>
                      )}
                    </h3>
                    <p>{n.model_name}</p>
                  </div>
                  <div className="model-provider">
                    <span>{protocols[n.pi_api]}</span>
                    <small>
                      上下文 ·{' '}
                      {n.context_window_tokens?.toLocaleString() || '自动识别'}
                    </small>
                  </div>
                  <div className="model-weight">
                    <b>{Number(shares[i].toFixed(1))}%</b>
                    <small>权重 {n.weight}</small>
                  </div>
                  <span
                    className="agent-state"
                    data-on={statusLabel(n) === '可用'}
                  >
                    {statusLabel(n)}
                  </span>
                  <span className="model-edit">
                    <PencilLine size={15} />
                    编辑
                  </span>
                </button>
              ))}
              {!nodes.length && <p className="agent-empty">暂无模型</p>}
            </section>
            {editor === 'calculate' ? (
              <CalculatorPanel settings={settings} onClose={close} />
            ) : (
              editor !== null && (
                <ModelEditor
                  key={
                    editor === 'pool'
                      ? 'pool'
                      : (settings.nodes[editor]?.id ?? 'new')
                  }
                  settings={settings}
                  index={editor}
                  onClose={close}
                  onSaved={(next) => {
                    setSettings(next);
                    close();
                    toast('success', '已保存，新请求将使用当前设置');
                  }}
                />
              )
            )}
          </>
        )
      )}
    </div>
  );
}

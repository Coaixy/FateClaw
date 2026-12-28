'use client';
import { useEffect, useState } from 'react';
import { ModelPreflightResult } from './model-preflight';
import type { ModelPreflight } from '@fateclaw/contracts/model-settings';
import { Cable, Save, Trash2 } from 'lucide-react';
import {
  admin,
  formatAdminErrorMessage,
  type AdminSystemConfigOverview,
  type AdminModelSettingsUpdate,
} from '@/lib/admin-api';
import { useConfirm } from '@/lib/use-confirm';
import { SidePanel } from '@/components/ui/workspace';
import { AdminAlert } from '@/components/ui/admin-states';
import { SettingSwitch } from '@/components/ui/setting-switch';
import {
  allocation,
  levels,
  protocols,
  toDraft,
  type NodeInput,
} from './model-settings';

export function ModelEditor({
  settings,
  index,
  onSaved,
  onClose,
}: {
  settings: AdminSystemConfigOverview;
  index: number | 'pool';
  onSaved: (next: AdminSystemConfigOverview) => void;
  onClose: () => void;
}) {
  const { confirm } = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(() => toDraft(settings));
  const creating = index === settings.nodes.length;
  const original = index !== 'pool' ? settings.nodes[index] : undefined;
  const [node, setNode] = useState<NodeInput>(
    () =>
      (index !== 'pool' && draft.nodes[index]) || {
        display_name: '',
        model_name: '',
        enabled: true,
        pi_api: 'openai-completions',
        base_url: null,
        context_window_tokens: null,
        weight: 1,
      },
  );
  const [checked, review] = useState<{
    draft: typeof draft;
    node: NodeInput;
    remove: boolean;
    report: ModelPreflight;
  }>();
  const current =
    checked?.draft === draft && checked.node === node ? checked : undefined;
  const savedId = original?.has_secret ? original.id : undefined;
  const [savedKey, setSavedKey] = useState<string | null>(savedId ? null : '');
  const [keyError, setKeyError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!savedId) return;
    const controller = new AbortController();
    setKeyError('');
    admin
      .modelKey(savedId, controller.signal)
      .then(({ api_key, revision }) => {
        if (controller.signal.aborted) return;
        if (settings.revision !== undefined && revision !== settings.revision) {
          setKeyError('模型已更新，请关闭并刷新列表');
          return;
        }
        setSavedKey(api_key);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setKeyError(formatAdminErrorMessage(e, '读取密钥失败'));
      });
    return () => controller.abort();
  }, [savedId, settings.revision, attempt]);
  const nodes = draft.nodes.slice();
  if (index !== 'pool') nodes[index] = node;
  const share = index === 'pool' ? 0 : allocation(nodes)[index];
  const changed =
    creating ||
    JSON.stringify({ ...draft, nodes }) !== JSON.stringify(toDraft(settings));
  const patch = (p: Partial<NodeInput>) => {
    setError('');
    if (p.enabled === false && draft.primary_node_id === node.id)
      setDraft({ ...draft, primary_node_id: undefined });
    setNode({ ...node, ...p });
  };
  const changedConnection =
    !!original &&
    (original.pi_api !== node.pi_api ||
      original.base_url !== (node.base_url?.trim() || null) ||
      (original.pi_api === 'anthropic-messages' &&
        original.auth_mode !== (node.auth_mode ?? 'anthropic_api_key')));
  const keyValue = node.api_key ?? (changedConnection ? '' : (savedKey ?? ''));
  const needsKey = node.enabled || !!original?.has_secret;
  const loadingKey = savedKey === null;
  async function save(remove = false) {
    if (busy || (!remove && loadingKey)) return;
    const next: AdminModelSettingsUpdate = {
      ...draft,
      nodes: remove ? nodes.filter((_, i) => i !== index) : nodes,
    };
    if (remove) delete next.primary_node_id;
    if (!next.nodes.some((n) => n.enabled)) {
      setError('至少需要一个启用的节点。');
      return;
    }
    setError('');
    setBusy(true);
    try {
      if (!current || current.remove !== remove || !current.report.ok) {
        const report = await admin.preflightModelSettings(next);
        review({ report, draft, node, remove });
        return;
      }
      if (
        remove &&
        !(await confirm({
          title: '移除节点',
          message: '移除「' + original?.display_name + '」？',
          confirmLabel: '移除',
          variant: 'danger',
        }))
      )
        return;
      onSaved(await admin.updateModelSettings(next));
    } catch (e) {
      setError(formatAdminErrorMessage(e, '保存失败，请检查填写的内容。'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <SidePanel
      title={
        index === 'pool' ? '对话与计费' : creating ? '新建模型' : '编辑模型'
      }
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        className="desk-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset className="model-form" disabled={busy}>
          {index === 'pool' ? (
            <>
              <div className="agent-toolbar">
                <strong>开放对话服务</strong>
                <SettingSwitch
                  label="开放对话服务"
                  checked={draft.enabled}
                  onChange={(enabled) => setDraft({ ...draft, enabled })}
                />
              </div>
              <p className="desk-muted">
                关闭后停止接收新问题，排队或需要再次调用模型的解读也会中止。
              </p>
              <label className="agent-field">
                服务名称
                <input
                  required
                  maxLength={120}
                  value={draft.display_name}
                  onChange={(e) =>
                    setDraft({ ...draft, display_name: e.target.value })
                  }
                />
              </label>
              <label className="agent-field">
                思考强度
                <select
                  value={draft.thinking_level}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      thinking_level: e.target
                        .value as AdminModelSettingsUpdate['thinking_level'],
                    })
                  }
                >
                  {Object.entries(levels).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            <>
              <div className="agent-toolbar">
                <div className="desk-actions">
                  <strong>
                    {original?.is_primary ? '已启用' : '启用模型'}
                  </strong>
                  {!original?.is_primary && (
                    <SettingSwitch
                      label="启用模型"
                      checked={node.enabled}
                      onChange={(enabled) => patch({ enabled })}
                    />
                  )}
                </div>
                {original?.is_primary ? (
                  <span className="agent-tag">主节点</span>
                ) : (
                  original &&
                  node.enabled && (
                    <label className="desk-actions">
                      <input
                        type="checkbox"
                        checked={draft.primary_node_id === node.id}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            primary_node_id: e.target.checked
                              ? node.id
                              : undefined,
                          })
                        }
                      />
                      设为主节点
                    </label>
                  )
                )}
              </div>
              <div className="agent-pair">
                <label className="agent-field">
                  显示名称
                  <input
                    required
                    maxLength={120}
                    value={node.display_name}
                    onChange={(e) => patch({ display_name: e.target.value })}
                  />
                </label>
                <label className="agent-field">
                  分配权重
                  <input
                    type="number"
                    required
                    min={1}
                    max={1000}
                    value={Number.isNaN(node.weight) ? '' : node.weight}
                    onChange={(e) => patch({ weight: e.target.valueAsNumber })}
                  />
                </label>
              </div>
              <div>
                <div className="agent-meter">
                  <span style={{ width: share + '%' }} />
                </div>
                <p className="desk-muted mt-2">预计分配 {share.toFixed(1)}%</p>
              </div>
              <div className="agent-toolbar model-sub">
                <h3>
                  <Cable size={17} />
                  模型连接
                </h3>
              </div>
              <div className="agent-pair">
                <label className="agent-field">
                  模型标识
                  <input
                    required
                    maxLength={120}
                    value={node.model_name}
                    onChange={(e) => patch({ model_name: e.target.value })}
                  />
                </label>
                <label className="agent-field">
                  接口协议
                  <select
                    value={node.pi_api}
                    onChange={(e) =>
                      patch({
                        pi_api: e.target.value as NodeInput['pi_api'],
                        auth_mode: undefined,
                      })
                    }
                  >
                    {Object.entries(protocols).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {node.pi_api === 'anthropic-messages' && (
                <label className="agent-field">
                  认证方式
                  <select
                    value={node.auth_mode || 'anthropic_api_key'}
                    onChange={(e) =>
                      patch({
                        auth_mode: e.target.value as NodeInput['auth_mode'],
                      })
                    }
                  >
                    <option value="anthropic_api_key">API 密钥</option>
                    <option value="claude_code_oauth_token">
                      Claude Code OAuth
                    </option>
                  </select>
                </label>
              )}
              <label className="agent-field">
                接口地址
                <input
                  type="url"
                  maxLength={500}
                  placeholder="供应商默认地址"
                  value={node.base_url ?? ''}
                  onChange={(e) => patch({ base_url: e.target.value || null })}
                />
              </label>
              <label className="agent-field">
                API 密钥
                <input
                  className="desk-key"
                  type="text"
                  required={needsKey}
                  disabled={loadingKey}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={2000}
                  placeholder={
                    keyError
                      ? ''
                      : loadingKey
                        ? '读取中…'
                        : changedConnection
                          ? '填写新连接的密钥'
                          : '填写供应商密钥'
                  }
                  value={keyValue}
                  onChange={(e) => {
                    const value = e.target.value;
                    const next = { ...node };
                    if (!changedConnection && value.trim() === savedKey)
                      delete next.api_key;
                    else next.api_key = value;
                    setNode(next);
                    setError('');
                  }}
                />
              </label>
              {keyError && (
                <div className="agent-toolbar">
                  <span className="text-error" role="alert">
                    {keyError}
                  </span>
                  <button
                    className="desk-button"
                    type="button"
                    onClick={() => setAttempt((v) => v + 1)}
                  >
                    重试
                  </button>
                </div>
              )}
              <label className="agent-field">
                上下文窗口（Token）
                <input
                  type="number"
                  min={8192}
                  max={2000000}
                  value={node.context_window_tokens ?? ''}
                  placeholder="自动识别"
                  onChange={(e) =>
                    patch({
                      context_window_tokens: e.target.valueAsNumber || null,
                    })
                  }
                />
              </label>
              {!!original?.failure_count && (
                <p className="desk-muted">
                  连续失败 {original.failure_count} 次
                  {original.cooldown_until
                    ? ' · ' +
                      new Date(original.cooldown_until).toLocaleString(
                        'zh-CN',
                      ) +
                      ' 后可重试'
                    : ''}
                </p>
              )}
            </>
          )}
          {(index === 'pool' || !settings.nodes.length) && (
            <>
              <div className="agent-pair">
                {(
                  [
                    'input_token_price_per_million_coins',
                    'output_token_price_per_million_coins',
                  ] as const
                ).map((key, i) => (
                  <label key={key} className="agent-field">
                    {i ? '输出单价' : '输入单价'}
                    <input
                      type="number"
                      required
                      min={1}
                      max={1000000}
                      value={
                        Number.isNaN(draft[key]) || draft[key] === 0
                          ? ''
                          : draft[key]
                      }
                      onChange={(e) =>
                        setDraft({ ...draft, [key]: e.target.valueAsNumber })
                      }
                    />
                  </label>
                ))}
              </div>
              <p className="desk-muted">
                按每百万 Token 的积分数填写，范围为 1 至
                1000000。新价格仅用于后续请求。
              </p>
            </>
          )}
        </fieldset>
        {error && (
          <AdminAlert tone="error">
            <span role="alert">{error}</span>
          </AdminAlert>
        )}
        {current && <ModelPreflightResult report={current.report} />}
        <div className="agent-toolbar model-save">
          {original && !original.is_primary ? (
            <button
              className="desk-button text-error"
              type="button"
              disabled={busy}
              onClick={() => void save(true)}
            >
              <Trash2 size={15} />
              {current?.remove && current.report.ok ? '确认移除' : '预检移除'}
            </button>
          ) : (
            <span />
          )}
          <div className="desk-actions">
            <button
              className="desk-button"
              type="button"
              disabled={busy}
              onClick={onClose}
            >
              取消
            </button>
            <button
              type="submit"
              className="desk-button solid"
              disabled={
                busy ||
                (current?.report.ok && !current.remove && !changed) ||
                loadingKey ||
                (index !== 'pool' && needsKey && !keyValue.trim())
              }
            >
              <Save size={15} />
              {busy
                ? '处理中…'
                : !current || current.remove || !current.report.ok
                  ? '检查配置'
                  : creating
                    ? '确认创建'
                    : '确认保存'}
            </button>
          </div>
        </div>
      </form>
    </SidePanel>
  );
}

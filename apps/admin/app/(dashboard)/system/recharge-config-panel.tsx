'use client';

import { useEffect, useState } from 'react';
import {
  Check,
  WalletCards,
  SlidersHorizontal,
  ListChecks,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  Save,
} from 'lucide-react';
import { PageHeading } from '@/components/ui/workspace';
import { AdminAlert } from '@/components/ui/admin-states';
import type {
  AdminRechargePaymentConfig,
  AdminRechargePaymentConfigUpdate,
} from '@/lib/admin-api';
import { useToast } from '@/lib/use-toast';

type RechargeDraft = Required<AdminRechargePaymentConfigUpdate>;

function fields(c: AdminRechargePaymentConfig): RechargeDraft {
  return {
    enabled: c.enabled,
    min_coins: c.min_coins,
    max_coins: c.max_coins,
    epay_platform_id: c.epay_platform_id,
    epay_url_prefix: c.epay_url_prefix,
    epay_merchant_key: '',
    epay_merchant_private_key: '',
    epay_platform_public_key: c.epay_platform_public_key,
  };
}
function Callback({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();
  return (
    <div className="desk-callback">
      <span>{label}</span>
      <div>
        <code>{value || '未生成'}</code>
        <button
          type="button"
          className="desk-button square"
          disabled={!value}
          aria-label={'复制' + label}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            } catch {
              toast('error', '复制失败，请手动选择地址');
            }
          }}
        >
          {copied ? <Check size={15} /> : <Copy size={15} />}
        </button>
      </div>
    </div>
  );
}

export function RechargeConfigPanel({
  config,
  onSave,
  busy,
  error,
}: {
  config: AdminRechargePaymentConfig;
  onSave: (value: AdminRechargePaymentConfigUpdate) => Promise<void>;
  busy: boolean;
  error: string;
}) {
  const [draft, setDraft] = useState(() => fields(config));
  useEffect(() => {
    setDraft(fields(config));
  }, [config]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(fields(config));
  const update = (value: Partial<RechargeDraft>) =>
    setDraft((prev) => ({ ...prev, ...value }));
  const amountValid = [draft.min_coins, draft.max_coins].every(
    (v) => /^\d{1,12}(\.\d{1,2})?$/.test(v.trim()) && Number(v) > 0,
  );
  const merchantChanged =
    draft.epay_url_prefix.trim() !== config.epay_url_prefix ||
    draft.epay_platform_id !== config.epay_platform_id;
  const queryKey = draft.epay_merchant_key.trim();
  const privateKey = draft.epay_merchant_private_key.trim();
  const needsNewKeys =
    merchantChanged &&
    ((config.has_merchant_key && !queryKey) ||
      (config.has_merchant_private_key && !privateKey));
  const complete = !!(
    draft.epay_url_prefix.trim() &&
    draft.epay_platform_id &&
    (queryKey || config.has_merchant_key) &&
    (privateKey || config.has_merchant_private_key) &&
    draft.epay_platform_public_key.trim()
  );
  const reason = !amountValid
    ? '请输入正数，最多 12 位整数和 2 位小数'
    : Number(draft.max_coins) < Number(draft.min_coins)
      ? '最高金额不能低于最低金额'
      : needsNewKeys
        ? '网关或商户 ID 已更改，请重新填写商户私钥和查询密钥'
        : draft.enabled && !complete
          ? '开启前请补齐网关地址、商户 ID 和密钥'
          : '';
  return (
    <form
      className="desk-stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && !busy && !reason)
          void onSave({
            ...draft,
            epay_merchant_key: queryKey || undefined,
            epay_merchant_private_key: privateKey || undefined,
          });
      }}
    >
      <PageHeading title="充值配置" icon={WalletCards}>
        {dirty && (
          <button
            type="button"
            className="desk-button"
            disabled={busy}
            onClick={() => {
              setDraft(fields(config));
            }}
          >
            还原
          </button>
        )}
        <button
          className="desk-button solid"
          type="submit"
          disabled={!dirty || busy || !!reason}
        >
          {busy ? (
            <Loader2 className="animate-spin" size={15} />
          ) : (
            <Save size={15} />
          )}
          保存更改
        </button>
      </PageHeading>
      {error && <AdminAlert tone="error">{error}</AdminAlert>}
      <fieldset disabled={busy} className="desk-pay-grid">
        <div className="desk-stack">
          <section className="desk-panel desk-pay">
            <header>
              <h2>
                <SlidersHorizontal />
                充值规则
              </h2>
              <button
                type="button"
                className="desk-switch"
                role="switch"
                aria-label="开启充值"
                aria-checked={draft.enabled}
                onClick={() => update({ enabled: !draft.enabled })}
              >
                {draft.enabled ? '开启' : '关闭'}
                <i />
              </button>
            </header>
            <div className="desk-pair">
              <label className="desk-field">
                单次最低积分
                <input
                  inputMode="decimal"
                  value={draft.min_coins}
                  onChange={(e) => update({ min_coins: e.target.value })}
                />
              </label>
              <label className="desk-field">
                单次最高积分
                <input
                  inputMode="decimal"
                  value={draft.max_coins}
                  onChange={(e) => update({ max_coins: e.target.value })}
                />
              </label>
            </div>
            {reason && (
              <p className="desk-issue" role="status">
                {reason}
              </p>
            )}
          </section>
          <section className="desk-panel desk-pay">
            <header>
              <h2>
                <KeyRound />
                易支付
              </h2>
            </header>
            <div className="desk-pair pay-merchant">
              <label className="desk-field">
                网关地址
                <input
                  type="url"
                  maxLength={500}
                  value={draft.epay_url_prefix}
                  onChange={(e) => update({ epay_url_prefix: e.target.value })}
                  placeholder="https://pay.example.com/"
                />
              </label>
              <label className="desk-field">
                商户 ID
                <input
                  inputMode="numeric"
                  value={draft.epay_platform_id ?? ''}
                  onChange={(e) => {
                    if (/^\d*$/.test(e.target.value))
                      update({
                        epay_platform_id: Number(e.target.value) || null,
                      });
                  }}
                  placeholder="填写商户 ID"
                />
              </label>
            </div>
            <label className="desk-field">
              商户查询密钥
              <input
                type="password"
                className="desk-key"
                autoComplete="new-password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={1000}
                value={draft.epay_merchant_key}
                onChange={(e) => update({ epay_merchant_key: e.target.value })}
                placeholder={
                  config.has_merchant_key && !merchantChanged
                    ? '已配置，留空保留原密钥'
                    : '填写查询密钥'
                }
              />
            </label>
            {(
              ['epay_merchant_private_key', 'epay_platform_public_key'] as const
            ).map((field, index) => (
              <label className="desk-field" key={field}>
                {index === 0 ? '商户私钥' : '平台公钥'}
                <textarea
                  rows={4}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={8000}
                  value={draft[field]}
                  onChange={(e) => update({ [field]: e.target.value })}
                  placeholder={
                    index === 0
                      ? config.has_merchant_private_key && !merchantChanged
                        ? '已配置，留空保留原私钥'
                        : '粘贴商户私钥'
                      : '粘贴平台公钥'
                  }
                />
              </label>
            ))}
          </section>
        </div>
        <aside className="desk-stack">
          <section className="desk-panel desk-pay">
            <header>
              <h2>
                <Link2 />
                回调地址
              </h2>
            </header>
            <Callback label="异步通知地址" value={config.notify_url} />
            <Callback label="支付完成返回地址" value={config.return_url} />
          </section>
          <section className="desk-panel desk-pay">
            <header>
              <h2>
                <ListChecks />
                当前配置
              </h2>
              <span className={config.enabled ? 'text-success' : 'text-muted'}>
                {config.enabled ? '已开启' : '已关闭'}
              </span>
            </header>
            <div className="desk-pay-fact">
              <span>单次积分</span>
              {config.min_coins} – {config.max_coins}
            </div>
            <div className="desk-pay-fact">
              <span>最近更新</span>
              {new Date(config.updated_at).toLocaleString('zh-CN', {
                hour12: false,
              })}
            </div>
            {dirty && (
              <span className="text-warning" role="status">
                有未保存的更改
              </span>
            )}
          </section>
        </aside>
      </fieldset>
    </form>
  );
}

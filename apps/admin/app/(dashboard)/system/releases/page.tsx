'use client';
import { useEffect, useState } from 'react';
import {
  BadgeCheck,
  Brain,
  Puzzle,
  Boxes,
  History,
  Undo2,
  Rocket,
} from 'lucide-react';
import type {
  SiteReleaseList,
  SitePlan,
  SitePreview,
} from '@fateclaw/contracts/agent';
import { ReleaseEditor } from '@/components/release-editor';
import { ModelPreflightResult } from '@/components/models/model-preflight';
import { PageHeading, Figures, SidePanel } from '@/components/ui/workspace';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';
import { adminRequest, formatAdminErrorMessage } from '@/lib/admin-api';
import { useToast } from '@/lib/use-toast';

const url = '/api/admin/site-releases';
type Candidate = {
  version: string;
  label: string;
  plan?: SitePlan;
  restore?: string;
};
type HistoryItem = SiteReleaseList['history'][number];

function Console({
  data,
  reload,
}: {
  data: SiteReleaseList;
  reload: () => void;
}) {
  const [plan, edit] = useState<SitePlan>();
  const [label, name] = useState('');
  const [pending, check] = useState<{
    input: Candidate;
    preview: SitePreview;
  }>();
  const [busy, lock] = useState(false),
    [error, fail] = useState('');
  const active = data.history.find((r) => r.id === data.current);
  const { toast } = useToast();
  const preview = async (item?: HistoryItem) => {
    if (busy) return;
    const input: Candidate = {
      version: data.version,
      ...(item
        ? { label: ('回退 · ' + item.label).slice(0, 100), restore: item.id }
        : { label: label.trim(), plan }),
    };
    lock(true);
    fail('');
    try {
      const preview = await adminRequest<SitePreview>(url + '/preview', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      check({ input, preview });
    } catch (e) {
      fail(formatAdminErrorMessage(e, '预检失败'));
    } finally {
      lock(false);
    }
  };
  const publish = async () => {
    if (!pending || busy || !pending.preview.check.ok) return;
    lock(true);
    fail('');
    try {
      const result = await adminRequest<SitePreview>(url + '/publish', {
        method: 'POST',
        body: JSON.stringify({
          ...pending.input,
          confirm: pending.preview.confirm,
        }),
      });
      if (!result.released) throw Error('发布未完成');
      toast('success', pending.input.restore ? '已回退' : '已发布');
      reload();
    } catch (e) {
      check(undefined);
      fail(formatAdminErrorMessage(e, '发布失败'));
    } finally {
      lock(false);
    }
  };
  return (
    <>
      <PageHeading
        title="联合发布"
        icon={BadgeCheck}
        busy={busy}
        onRefresh={!plan ? reload : undefined}
      >
        {!plan &&
          (data.nodes.length ? (
            <button
              type="button"
              className="desk-button solid"
              disabled={busy}
              onClick={() => {
                name('');
                fail('');
                edit(data.plan);
              }}
            >
              <Rocket size={15} />
              新建联合版本
            </button>
          ) : (
            <a href="/system/models/" className="desk-button solid">
              配置模型
            </a>
          ))}
      </PageHeading>
      <Figures
        items={[
          {
            icon: BadgeCheck,
            label: '当前版本',
            value: active?.label ?? '独立配置',
          },
          { icon: Brain, label: '人格版本', value: String(data.profile) },
          {
            icon: Puzzle,
            label: '已发布技能',
            value: String(data.plan.skills.length),
          },
          { icon: Boxes, label: '模型池版本', value: String(data.model) },
        ]}
      />
      {error && <AdminAlert tone="error">{error}</AdminAlert>}
      {plan && (
        <form
          className="desk-panel owner-card"
          onSubmit={(e) => {
            e.preventDefault();
            void preview();
          }}
        >
          <fieldset disabled={busy} className="desk-stack min-w-0">
            <label className="agent-field">
              版本名称
              <input
                value={label}
                required
                maxLength={100}
                onChange={(e) => name(e.target.value)}
              />
            </label>
            <ReleaseEditor
              data={data}
              plan={plan}
              edit={(next) => {
                edit(next);
                fail('');
              }}
            />
            <div className="lf-ops-actions justify-end">
              <button
                type="button"
                className="desk-button"
                onClick={() => {
                  edit(undefined);
                  fail('');
                }}
              >
                取消
              </button>
              <button
                type="submit"
                className="desk-button solid"
                disabled={!label.trim() || !plan.pool.primary}
              >
                发布预检
              </button>
            </div>
          </fieldset>
        </form>
      )}
      <section className="desk-panel owner-card">
        <header className="mb-4">
          <h2>
            <History />
            发布历史
          </h2>
        </header>
        {!data.history.length && <span className="desk-muted">暂无版本</span>}
        {data.history.map((r) => (
          <article key={r.id} className="lf-ops-row">
            <div>
              <b>{r.label}</b>
              <small>
                {new Date(r.created).toLocaleString('zh-CN')} · 人格 {r.profile}{' '}
                · 技能 {r.skill_count} · 模型池 {r.model} · 请求 {r.turns}
              </small>
              <small>{r.id}</small>
              {r.source && (
                <small>
                  来源 ·{' '}
                  {data.history.find((x) => x.id === r.source)?.label ??
                    r.source}
                </small>
              )}
            </div>
            {data.current === r.id ? (
              <b className="text-[var(--jade-rich)]">已生效</b>
            ) : (
              <button
                type="button"
                className="desk-button"
                disabled={busy || !!plan}
                onClick={() => void preview(r)}
              >
                <Undo2 size={15} />
                回退预检
              </button>
            )}
          </article>
        ))}
      </section>
      {pending && (
        <SidePanel
          title={pending.input.restore ? '回退预览' : '发布预览'}
          onClose={() => {
            if (!busy) check(undefined);
          }}
        >
          <div className="desk-stack break-words">
            <h3 className="text-xl font-semibold">{pending.input.label}</h3>
            {!!pending.preview.changes.length && (
              <div className="lf-ops-actions">
                {pending.preview.changes.map((x) => (
                  <span
                    className="rounded-lg bg-surface-soft px-3 py-2 text-sm"
                    key={x}
                  >
                    {x}
                  </span>
                ))}
              </div>
            )}
            <dl className="grid gap-3 text-sm">
              {[
                ['主节点', pending.preview.target.primary],
                ['启用节点', pending.preview.target.nodes],
                ['技能', pending.preview.target.skills.join('、') || '—'],
                ['输入（积分 / 百万 Token）', pending.preview.target.input],
                ['输出（积分 / 百万 Token）', pending.preview.target.output],
              ].map(([key, value]) => (
                <div className="flex flex-wrap justify-between gap-3" key={key}>
                  <dt className="desk-muted">{key}</dt>
                  <dd className="break-all">{value}</dd>
                </div>
              ))}
            </dl>
            <ModelPreflightResult report={pending.preview.check} />
            <div className="lf-ops-actions justify-end">
              <button
                className="desk-button"
                disabled={busy}
                onClick={() => check(undefined)}
              >
                取消
              </button>
              <button
                className="desk-button solid"
                disabled={busy || !pending.preview.check.ok}
                onClick={() => void publish()}
              >
                {pending.input.restore ? '确认回退' : '确认发布'}
              </button>
            </div>
          </div>
        </SidePanel>
      )}
    </>
  );
}

export default function Releases() {
  const [data, set] = useState<SiteReleaseList>();
  const [error, fail] = useState('');
  const [nonce, refresh] = useState(0);
  const reload = () => {
    set(undefined);
    fail('');
    refresh((n) => n + 1);
  };
  useEffect(() => {
    const abort = new AbortController();
    void adminRequest<SiteReleaseList>(url, { signal: abort.signal })
      .then((x) => {
        if (!abort.signal.aborted) set(x);
      })
      .catch((e) => {
        if (!abort.signal.aborted) fail(e.message);
      });
    return () => abort.abort();
  }, [nonce]);
  return (
    <div className="desk-stack">
      {data ? (
        <Console data={data} reload={reload} />
      ) : error ? (
        <>
          <AdminAlert tone="error">{error}</AdminAlert>
          <button className="desk-button" onClick={reload}>
            重试
          </button>
        </>
      ) : (
        <AdminLoadingState />
      )}
    </div>
  );
}

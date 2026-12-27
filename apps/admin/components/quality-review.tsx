'use client';
import { useEffect, useState, type FormEvent } from 'react';
import {
  BadgeCheck,
  ChartNoAxesCombined,
  CircleAlert,
  Repeat2,
  ListChecks,
} from 'lucide-react';
import { adminRequest, formatAdminErrorMessage } from '@/lib/admin-api';
import { Figures, PageHeading, SidePanel } from './ui/workspace';
import { AdminLoadingState, AdminAlert } from './ui/admin-states';

const endpoint = '/api/admin/operations/quality';
const statuses = {
  pending: '待审核',
  approved: '审核通过',
  needs_fix: '需修复',
  not_reviewed: '暂不审核',
};
type Status = keyof typeof statuses;
type Item = {
  id: string;
  fixture: { label: string; facts?: string };
  status: Status;
  notes: string;
  fact_error: boolean | null;
  repeat_question: boolean | null;
  verified?: boolean | null;
  version?: string;
};
type Stats = {
  total: number;
  engine_valid: number;
  reviewed: number;
  fact_error_rate: number | null;
  repeat_question_rate: number | null;
};
type Report = { items: Item[]; stats: Stats };
const rate = (value: number | null) =>
  value === null ? '—' : (value * 100).toFixed(1) + '%';

function ReviewForm({
  item,
  cancel,
  done,
}: {
  item: Item;
  cancel: () => void;
  done: () => void;
}) {
  const [busy, lock] = useState(false),
    [error, fail] = useState('');
  const [status, choose] = useState<Status>(item.status);
  const marked = status === 'approved' || status === 'needs_fix';
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const flag = (key: string) =>
      !marked || !form.get(key) ? null : form.get(key) === 'yes';
    lock(true);
    fail('');
    try {
      await adminRequest(endpoint, {
        method: 'PATCH',
        body: JSON.stringify({
          id: item.id,
          status,
          version: item.version ?? '',
          notes: form.get('notes'),
          fact_error: flag('fact_error'),
          repeat_question: flag('repeat_question'),
        }),
      });
      done();
    } catch (e) {
      fail(formatAdminErrorMessage(e, '保存失败'));
    } finally {
      lock(false);
    }
  };
  return (
    <SidePanel
      title={item.fixture.label}
      onClose={() => {
        if (!busy) cancel();
      }}
    >
      <form onSubmit={save}>
        <fieldset disabled={busy} className="desk-stack min-w-0">
          {item.fixture.facts && <b>{item.fixture.facts}</b>}
          <label className="agent-field">
            审核结论
            <select
              value={status}
              onChange={(e) => choose(e.target.value as Status)}
            >
              {Object.entries(statuses).map(([id, text]) => (
                <option key={id} value={id}>
                  {text}
                </option>
              ))}
            </select>
          </label>
          {(['fact_error', 'repeat_question'] as const).map((key) => (
            <label key={key} className="agent-field">
              {key === 'fact_error' ? '事实差错' : '重复提问'}
              <select
                name={key}
                disabled={!marked}
                defaultValue={
                  item[key] === null ? '' : item[key] ? 'yes' : 'no'
                }
              >
                <option value="">未判定</option>
                <option value="no">无</option>
                <option value="yes">有</option>
              </select>
            </label>
          ))}
          <label className="agent-field">
            备注
            <textarea
              name="notes"
              className="min-w-0 rounded-xl border border-hairline p-3 text-sm"
              rows={5}
              maxLength={2000}
              defaultValue={item.notes}
            />
          </label>
          {error && <AdminAlert tone="error">{error}</AdminAlert>}
          <div className="desk-actions justify-end">
            <button className="desk-button" type="button" onClick={cancel}>
              取消
            </button>
            <button className="desk-button solid">保存审核</button>
          </div>
        </fieldset>
      </form>
    </SidePanel>
  );
}
export function QualityReview() {
  const [report, set] = useState<Report>(),
    [selected, edit] = useState<Item>(),
    [error, fail] = useState('');
  const [nonce, refresh] = useState(0);
  const [status, filter] = useState('all');
  useEffect(() => {
    const controller = new AbortController();
    fail('');
    void adminRequest<Report>(endpoint, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) set(data);
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(e.message);
      });
    return () => controller.abort();
  }, [nonce]);
  const reload = () => {
    edit(undefined);
    set(undefined);
    refresh((n) => n + 1);
  };
  const stats = report?.stats;
  const rows =
    report?.items.filter((r) => status === 'all' || r.status === status) ?? [];
  return (
    <div className="desk-stack">
      <PageHeading title="解读质量评测" icon={BadgeCheck} onRefresh={reload} />
      {error ? (
        <AdminAlert tone="error">{error}</AdminAlert>
      ) : !stats ? (
        <AdminLoadingState />
      ) : (
        <>
          <Figures
            items={[
              {
                label: '引擎校验',
                icon: ChartNoAxesCombined,
                value: stats.engine_valid + ' / ' + stats.total,
              },
              {
                label: '人工审核',
                icon: ListChecks,
                value: stats.reviewed + ' / ' + stats.total,
              },
              {
                label: '事实差错率',
                icon: CircleAlert,
                value: rate(stats.fact_error_rate),
              },
              {
                label: '重复提问率',
                icon: Repeat2,
                value: rate(stats.repeat_question_rate),
              },
            ]}
          />
          <section className="desk-panel owner-card">
            <header className="mb-4">
              <h2>七术固定样例</h2>
              <select
                value={status}
                onChange={(e) => filter(e.target.value)}
                aria-label="审核状态"
              >
                <option value="all">全部状态</option>
                {Object.entries(statuses).map(([id, text]) => (
                  <option key={id} value={id}>
                    {text}
                  </option>
                ))}
              </select>
            </header>
            {!rows.length && <span className="desk-muted">暂无记录</span>}
            {rows.map((item) => (
              <article className="lf-ops-row" key={item.id}>
                <div>
                  <b>{item.fixture.label.replace(/固定样例$/, '')}</b>
                  <small>{item.fixture.facts ?? '—'}</small>
                  {item.notes && <small>{item.notes}</small>}
                </div>
                <div className="lf-ops-actions text-sm">
                  <span
                    className={
                      item.verified === false ? 'text-error' : 'text-muted'
                    }
                  >
                    {item.verified == null
                      ? '未校验'
                      : item.verified
                        ? '校验通过'
                        : '校验异常'}
                  </span>
                  <span>{statuses[item.status]}</span>
                  <button className="desk-button" onClick={() => edit(item)}>
                    审核
                  </button>
                </div>
              </article>
            ))}
          </section>
        </>
      )}
      {selected && (
        <ReviewForm
          item={selected}
          cancel={() => edit(undefined)}
          done={reload}
        />
      )}
    </div>
  );
}

'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { CircleDot } from 'lucide-react';
import { adminRequest } from '@/lib/admin-api';
import { PageHeading, SidePanel } from './ui/workspace';
import { AdminLoadingState, AdminAlert } from './ui/admin-states';
const names = {
  billing: '计费',
  order: '支付',
  delivery: '交付',
  model: '模型',
  skill: '技能',
  provider: '用量',
  memory: '记忆',
};
const states = {
  open: '待处理',
  investigating: '处理中',
  resolved: '已解决',
  ignored: '已忽略',
};
const targets = {
  billing: '/billing/',
  order: '/billing/',
  delivery: '/logs/',
  model: '/system/models/',
  skill: '/skills/',
  provider: '/billing/costs/review/',
  memory: '/system/memory/',
};
type Item = {
  kind: keyof typeof names;
  id: string;
  title: string;
  time: string;
  reason: string;
  followup_status: keyof typeof states;
  note?: string;
  assignee?: string;
  version: string;
  request_id?: string;
  active: boolean;
};
type Report = { items: Item[]; total: number; page: number; limit: number };

function Edit({
  row,
  close,
  saved,
}: {
  row: Item;
  close: () => void;
  saved: () => void;
}) {
  const [busy, lock] = useState(false),
    [error, fail] = useState('');
  const [status, choose] = useState(
    row.followup_status === 'open'
      ? 'investigating'
      : (row.followup_status as string),
  );
  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    lock(true);
    fail('');
    try {
      const assignee = String(data.get('assignee') ?? '').trim() || null;
      const note = String(data.get('note') ?? '').trim();
      if (status !== 'open' && (!assignee || !note))
        throw Error('请填写跟进人和备注。');
      await adminRequest('/api/admin/operations/exceptions', {
        method: 'PATCH',
        body: JSON.stringify({
          kind: row.kind,
          id: row.id,
          status,
          assignee,
          note,
          version: row.version,
        }),
      });
      saved();
    } catch (e) {
      fail(e instanceof Error ? e.message : '跟进失败，请刷新重试。');
    } finally {
      lock(false);
    }
  };
  return (
    <SidePanel
      title="跟进异常"
      onClose={() => {
        if (!busy) close();
      }}
    >
      <form onSubmit={save} className="agent-field">
        <p className="break-all">
          {row.title} · {row.id}
        </p>
        <label className="agent-field">
          处理状态
          <select value={status} onChange={(e) => choose(e.target.value)}>
            {Object.entries(states).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label className="agent-field">
          跟进人
          <input
            name="assignee"
            required={status !== 'open'}
            maxLength={80}
            defaultValue={row.assignee ?? ''}
          />
        </label>
        <label className="agent-field">
          备注
          <textarea
            className="agent-manuscript"
            name="note"
            rows={4}
            required={status !== 'open'}
            maxLength={1000}
            defaultValue={row.note ?? ''}
          />
        </label>
        {error && <AdminAlert tone="error">{error}</AdminAlert>}
        <button className="desk-button solid" disabled={busy}>
          保存跟进
        </button>
      </form>
    </SidePanel>
  );
}

export function OpsExceptionCenter() {
  const [status, setStatus] = useState('open'),
    [kind, filter] = useState('all'),
    [page, move] = useState(1);
  const [q, search] = useState(''),
    [nonce, refresh] = useState(0);
  const [data, set] = useState<Report>(),
    [error, fail] = useState(''),
    [selected, edit] = useState<Item>();
  useEffect(() => {
    let current = true;
    set(undefined);
    fail('');
    const params = new URLSearchParams({ status, kind, q, page: String(page) });
    void adminRequest<Report>('/api/admin/operations/exceptions?' + params)
      .then((x) => {
        if (current) set(x);
      })
      .catch((e) => {
        if (current) fail(e.message);
      });
    return () => {
      current = false;
    };
  }, [status, kind, q, page, nonce]);
  function reload() {
    refresh((n) => n + 1);
  }
  return (
    <div className="desk-stack">
      <PageHeading title="异常处理中心" icon={CircleDot} onRefresh={reload} />
      <section className="desk-panel owner-card">
        <form
          className="lf-ops-fields"
          onSubmit={(e) => {
            e.preventDefault();
            search(String(new FormData(e.currentTarget).get('q') ?? ''));
            move(1);
          }}
        >
          <label className="agent-field">
            处理状态
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                move(1);
              }}
            >
              <option value="all">全部状态</option>
              {Object.entries(states).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="agent-field">
            类型
            <select
              value={kind}
              onChange={(e) => {
                filter(e.target.value);
                move(1);
              }}
            >
              <option value="all">全部类型</option>
              {Object.entries(names).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="agent-field">
            编号或跟进人
            <input name="q" type="search" maxLength={128} />
          </label>
          <button className="desk-button self-end">搜索</button>
        </form>
        {error ? (
          <AdminAlert tone="error">{error}</AdminAlert>
        ) : !data ? (
          <AdminLoadingState />
        ) : (
          <>
            {!data.items.length && <p className="desk-muted">暂无记录</p>}
            {data.items.map((item) => (
              <article className="lf-ops-row" key={item.kind + item.id}>
                <div>
                  <b>
                    {item.title} · {states[item.followup_status]}
                  </b>
                  <small>
                    {names[item.kind]} ·{' '}
                    {new Date(item.time).toLocaleString('zh-CN')} ·{' '}
                    {item.reason}
                  </small>
                  <small>{item.id}</small>
                  {item.assignee && (
                    <small>
                      {item.assignee} · {item.note}
                    </small>
                  )}
                </div>
                <div className="lf-ops-actions">
                  {item.request_id && (
                    <a
                      className="desk-button"
                      href={
                        '/logs/?request_id=' +
                        encodeURIComponent(item.request_id)
                      }
                    >
                      查看请求
                    </a>
                  )}
                  {item.kind !== 'delivery' && (
                    <a className="desk-button" href={targets[item.kind]}>
                      查看{names[item.kind]}
                    </a>
                  )}
                  {item.active && (
                    <button
                      className="desk-button solid"
                      onClick={() => edit(item)}
                    >
                      跟进
                    </button>
                  )}
                </div>
              </article>
            ))}
            <div className="lf-ops-actions">
              <button
                className="desk-button"
                disabled={page <= 1}
                onClick={() => move(page - 1)}
              >
                上一页
              </button>
              第 {page} 页 · 共 {data.total} 条
              <button
                className="desk-button"
                disabled={page * data.limit >= data.total}
                onClick={() => move(page + 1)}
              >
                下一页
              </button>
            </div>
          </>
        )}
      </section>
      {selected && (
        <Edit
          row={selected}
          close={() => edit(undefined)}
          saved={() => {
            edit(undefined);
            move(1);
            reload();
          }}
        />
      )}
    </div>
  );
}

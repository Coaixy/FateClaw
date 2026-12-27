'use client';
import { useState, useEffect, type FormEvent } from 'react';
import { adminRequest } from '@/lib/admin-api';
import { useToast } from '@/lib/use-toast';
import { AdminAlert } from '@/components/ui/admin-states';

type Entry = {
  id: string;
  model_id: string;
  model_revision: number | null;
  created_at: string;
  purpose: string;
  usage_known: boolean;
  needs_rate: boolean;
};
type Kind = 'rate' | 'usage';
type Batch = {
  batch_id: string;
  kind: Kind;
  evidence_ref: string;
  input: number;
  output: number;
  calls: number;
  model_id: string;
  model_revision: number | null;
  created_at: string;
  withdrawn_at?: string;
  withdrawal_reason?: string;
};
type Report = { items: Entry[]; total: number; history: Batch[] };
const endpoint = '/api/admin/provider-costs/';
const stamp = (time: string) =>
  new Date(time).toLocaleString('zh-CN', { hour12: false });
const name = (kind: Kind) => (kind === 'rate' ? '历史采购价' : '实际用量');
const describe = (row: Entry | Batch) =>
  row.model_id +
  ' · ' +
  (row.model_revision === null ? '版本未知' : '版本 ' + row.model_revision);

function Evidence({
  row,
  kind,
  done,
  close,
}: {
  row: Entry;
  kind: Kind;
  done: () => void;
  close: () => void;
}) {
  const { toast } = useToast();
  const [range, batch] = useState(false),
    [busy, lock] = useState(false);
  const [preview, setPreview] = useState<{ preview: string; count: number }>();
  const pricing = kind === 'rate';
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const iso = (key: string) => new Date(String(data.get(key))).toISOString();
    lock(true);
    try {
      const result = await adminRequest<{ preview: string; count: number }>(
        endpoint + 'evidence',
        {
          method: 'POST',
          body: JSON.stringify({
            model: row.model_id,
            revision: row.model_revision,
            kind,
            ...(range
              ? { from: iso('from'), until: iso('until') }
              : { attempt: row.id }),
            input: Number(data.get('input')),
            output: Number(data.get('output')),
            reference: data.get('reference'),
            confirm: preview?.preview,
          }),
        },
      );
      if (!preview) setPreview(result);
      else {
        toast('success', '已核对 ' + result.count + ' 次调用');
        done();
      }
    } catch (e) {
      setPreview(undefined);
      toast('error', e instanceof Error ? e.message : '核对失败');
    } finally {
      lock(false);
    }
  }
  return (
    <form
      className="agent-field"
      onSubmit={submit}
      onChange={() => setPreview(undefined)}
    >
      <b>
        {name(kind)} · {describe(row)}
      </b>
      <small className="desk-muted">
        仅补齐缺项，不改用户账单。
        {pricing
          ? '单位为积分 / 百万 Token。'
          : '按供应商回执填写实际 Token 数。'}
        凭证仅填编号，勿填密钥或原始账单。
      </small>
      <fieldset className="lf-ops-fields" disabled={busy}>
        <label className="agent-field">
          凭证编号
          <input name="reference" required maxLength={120} />
        </label>
        {['input', 'output'].map((key) => (
          <label key={key} className="agent-field">
            {key === 'input' ? '输入' : '输出'}
            {pricing ? '单价' : '用量'}
            <input
              required
              type="number"
              name={key}
              min={0}
              step={pricing ? '0.000001' : 1}
              max={pricing ? 100000000 : 100000000000}
            />
          </label>
        ))}
        {pricing && row.model_revision !== null && (
          <label className="agent-field">
            适用范围
            <select
              value={range ? 'range' : 'one'}
              onChange={(e) => batch(e.target.value === 'range')}
            >
              <option value="one">仅此调用</option>
              <option value="range">同节点、同版本时间段</option>
            </select>
          </label>
        )}
        {range && (
          <>
            <label className="agent-field">
              生效时间（本地，含）
              <input type="datetime-local" name="from" required />
            </label>
            <label className="agent-field">
              结束时间（本地，不含）
              <input type="datetime-local" name="until" required />
            </label>
          </>
        )}
      </fieldset>
      {preview && (
        <p role="status">
          将补齐 {preview.count} 次调用的{name(kind)}，请核对凭证与适用范围。
        </p>
      )}
      <div className="lf-ops-actions">
        <button className="desk-button solid" disabled={busy}>
          {preview ? '确认登记' : '预览影响'}
        </button>
        <button
          type="button"
          className="desk-button"
          disabled={busy}
          onClick={close}
        >
          取消
        </button>
      </div>
    </form>
  );
}

export function CostReview({ onChange }: { onChange: () => void }) {
  const [report, set] = useState<Report>();
  const [gap, filter] = useState('all'),
    [page, move] = useState(1),
    [nonce, reload] = useState(0);
  const [selection, choose] = useState<{ id: string; kind: Kind }>();
  const [error, fail] = useState('');
  const { toast } = useToast();
  function done() {
    choose(undefined);
    move(1);
    reload((n) => n + 1);
    onChange();
  }
  useEffect(() => {
    let current = true;
    fail('');
    set(undefined);
    void adminRequest<Report>(
      endpoint + 'review?' + new URLSearchParams({ gap, page: String(page) }),
    )
      .then((data) => {
        if (current) set(data);
      })
      .catch((e) => {
        if (current) fail(e.message);
      });
    return () => {
      current = false;
    };
  }, [gap, page, nonce]);
  const withdraw = async (e: FormEvent<HTMLFormElement>, batch: string) => {
    e.preventDefault();
    const reason = new FormData(e.currentTarget).get('reason');
    try {
      await adminRequest(endpoint + 'withdraw', {
        method: 'POST',
        body: JSON.stringify({ batch, reason }),
      });
      toast('success', '该批次已撤销');
      done();
    } catch (e) {
      toast('error', e instanceof Error ? e.message : '撤销失败');
    }
  };
  return (
    <section className="desk-panel owner-card">
      <header>
        <h2>采购凭证核对</h2>
        <select
          aria-label="待核对类型"
          value={gap}
          onChange={(e) => {
            filter(e.target.value);
            move(1);
            choose(undefined);
          }}
        >
          <option value="all">全部缺项</option>
          <option value="usage">缺用量</option>
          <option value="rate">缺采购价</option>
        </select>
      </header>
      <p className="desk-muted">
        全部历史 · 排除调用中 · 同一调用只列一次
        {report ? ' · ' + report.total + ' 次' : ''}
      </p>
      {error && <AdminAlert tone="error">{error}</AdminAlert>}
      {report?.items.map((r) => (
        <article key={r.id} className="lf-ops-row">
          <div>
            <b>{describe(r)}</b>
            <small>
              {stamp(r.created_at)} · {r.purpose} · {r.id}
            </small>
          </div>
          <div className="lf-ops-actions">
            {!r.usage_known && (
              <button
                className="desk-button"
                onClick={() => choose({ id: r.id, kind: 'usage' })}
              >
                核对用量
              </button>
            )}
            {r.needs_rate && (
              <button
                className="desk-button"
                onClick={() => choose({ id: r.id, kind: 'rate' })}
              >
                核对单价
              </button>
            )}
          </div>
          {selection?.id === r.id && (
            <Evidence
              key={selection.kind}
              row={r}
              kind={selection.kind}
              done={done}
              close={() => choose(undefined)}
            />
          )}
        </article>
      ))}
      {report && !report.items.length && (
        <p className="desk-muted">本页没有待核对记录。</p>
      )}
      <div className="lf-ops-actions">
        <button
          className="desk-button"
          disabled={page <= 1}
          onClick={() => move(page - 1)}
        >
          上一页
        </button>
        第 {page} 页
        <button
          className="desk-button"
          disabled={!report || page * 25 >= report.total}
          onClick={() => move(page + 1)}
        >
          下一页
        </button>
        <button className="desk-button" onClick={() => reload((n) => n + 1)}>
          重新核对
        </button>
      </div>
      {!!report?.history.length && (
        <details>
          <summary>最近登记的凭证</summary>
          {report.history.map((b) => (
            <div key={b.batch_id} className="lf-ops-row">
              <div>
                <b>
                  {b.evidence_ref} · {name(b.kind)} · {b.calls} 次
                </b>
                <small>
                  {describe(b)} · 输入 {b.input} · 输出 {b.output} ·{' '}
                  {stamp(b.created_at)}
                </small>
              </div>
              {b.withdrawn_at ? (
                <span>已撤销 · {b.withdrawal_reason}</span>
              ) : (
                <details>
                  <summary>撤销整批</summary>
                  <form
                    className="agent-field"
                    onSubmit={(e) => withdraw(e, b.batch_id)}
                  >
                    <label>
                      撤销原因
                      <input
                        name="reason"
                        required
                        minLength={2}
                        maxLength={160}
                      />
                    </label>
                    <button className="desk-button">
                      确认撤销 {b.calls} 次
                    </button>
                  </form>
                </details>
              )}
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

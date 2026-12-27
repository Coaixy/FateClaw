'use client';
import { useEffect, useState } from 'react';
import { adminRequest } from '@/lib/admin-api';
type Report = {
  version: string;
  profile: number;
  model: number;
  history: Array<{
    id: string;
    label: string;
    created: string;
    profile: number;
    model: number;
    skill_count: number;
    turns: number;
  }>;
};
export default function Releases() {
  const [data, set] = useState<Report>();
  const [error, fail] = useState('');
  useEffect(() => {
    adminRequest<Report>('/api/admin/site-releases')
      .then(set)
      .catch((e) => fail(e.message));
  }, []);
  return (
    <main className="desk-stack">
      <h1>联合版本发布</h1>
      <p className="desk-muted">
        人格、技能路由和模型配置的版本追踪。密钥和接口地址不进入快照。
      </p>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <section className="desk-panel owner-card">
            <b>当前摘要版本</b>
            <p>{data.version}</p>
            <small>
              人格 {data.profile} · 模型配置 {data.model}
            </small>
          </section>
          <section className="desk-panel owner-card">
            <h2>发布历史</h2>
            {data.history.map((x) => (
              <article className="lf-ops-row" key={x.id}>
                <div>
                  <b>{x.label}</b>
                  <small>
                    {new Date(x.created).toLocaleString('zh-CN')} · 人格{' '}
                    {x.profile} · 模型 {x.model} · 技能 {x.skill_count} · 请求{' '}
                    {x.turns}
                  </small>
                </div>
              </article>
            ))}
          </section>
        </>
      )}
    </main>
  );
}

'use client';
import { useState } from 'react';
import {
  CHART_TITLES,
  type SitePlan,
  type SiteReleaseList,
  type SiteRoute,
} from '@fateclaw/contracts/agent';
import { Segments } from './ui/workspace';
import { levels } from './models/model-settings';

const sections = [
  { id: 'profile', name: '人格' },
  { id: 'skills', name: '技能路由' },
  { id: 'pool', name: '模型与计费' },
] as const;
const profileLabels = {
  identity: '身份',
  style: '风格',
  instructions: '指令',
  interpretation: '解读',
  tools: '工具',
};
const title = (chart: string) =>
  CHART_TITLES[chart as keyof typeof CHART_TITLES] ?? chart;

function SkillEditor({
  row,
  chosen,
  charts,
  change,
}: {
  row: SiteReleaseList['skills'][number];
  chosen?: SiteRoute;
  charts: string[];
  change: (route?: SiteRoute) => void;
}) {
  const [aliases, names] = useState(chosen?.aliases.join('、') ?? '');
  return (
    <div className="grid gap-4 border-t border-hairline pt-4">
      <div className="lf-ops-actions justify-between">
        <label className="lf-ops-actions">
          <input
            type="checkbox"
            checked={!!chosen}
            onChange={(e) =>
              change(
                !e.target.checked
                  ? undefined
                  : {
                      id: row.id,
                      revision: row.current ?? row.draft,
                      scope: row.description ?? '',
                      chart: '',
                      priority: 50,
                      isDefault: false,
                      aliases: [],
                    },
              )
            }
          />
          {row.name}
        </label>
        {chosen && (
          <select
            aria-label={row.name + '版本'}
            value={chosen.revision}
            onChange={(e) => change({ ...chosen, revision: e.target.value })}
          >
            {row.current && (
              <option value={row.current}>
                已发布 · {row.current.slice(0, 8)}
              </option>
            )}
            {row.current !== row.draft && (
              <option value={row.draft}>草稿 · {row.draft.slice(0, 8)}</option>
            )}
          </select>
        )}
      </div>
      {chosen && (
        <>
          <div className="lf-ops-fields">
            <label className="agent-field">
              适用盘种
              <select
                value={chosen.chart}
                onChange={(e) =>
                  change({ ...chosen, chart: e.target.value, isDefault: false })
                }
              >
                <option value="">通用</option>
                {charts.map((chart) => (
                  <option key={chart} value={chart}>
                    {title(chart)}
                  </option>
                ))}
              </select>
            </label>
            <label className="agent-field">
              优先级
              <input
                type="number"
                min={0}
                max={100}
                required
                value={chosen.priority}
                onChange={(e) =>
                  change({ ...chosen, priority: Number(e.target.value) })
                }
              />
            </label>
            <label className="agent-field">
              流派别名
              <input
                value={aliases}
                onChange={(e) => {
                  const text = e.target.value;
                  names(text);
                  change({
                    ...chosen,
                    aliases: Array.from(
                      new Set(
                        text
                          .split(/[、，,]/)
                          .map((s) => s.trim())
                          .filter(Boolean),
                      ),
                    ),
                  });
                }}
              />
            </label>
          </div>
          <label className="agent-field">
            适用范围
            <input
              value={chosen.scope}
              maxLength={350}
              onChange={(e) => change({ ...chosen, scope: e.target.value })}
            />
          </label>
          {chosen.chart && (
            <label className="lf-ops-actions">
              <input
                type="checkbox"
                checked={chosen.isDefault}
                onChange={(e) =>
                  change({ ...chosen, isDefault: e.target.checked })
                }
              />
              默认解读
            </label>
          )}
        </>
      )}
    </div>
  );
}

export function ReleaseEditor({
  data,
  plan,
  edit,
}: {
  data: SiteReleaseList;
  plan: SitePlan;
  edit: (plan: SitePlan) => void;
}) {
  const [tab, setTab] = useState<(typeof sections)[number]['id']>('profile');
  const { pool, profile, skills } = plan;
  const update = (p: Partial<SitePlan['pool']>) =>
    edit({ ...plan, pool: { ...pool, ...p } });
  const revise = (id: string, route?: SiteRoute) => {
    const next = skills
      .filter((s) => s.id !== id)
      .map((s) =>
        s.isDefault && route?.isDefault && s.chart === route.chart
          ? { ...s, isDefault: false }
          : s,
      );
    if (route) next.push(route);
    edit({ ...plan, skills: next });
  };
  return (
    <>
      <Segments
        label="联合配置"
        value={tab}
        options={sections}
        onChange={setTab}
      />
      {tab === 'profile' && (
        <div className="grid gap-4 md:grid-cols-2">
          {(
            Object.keys(profileLabels) as Array<keyof typeof profileLabels>
          ).map((k) => (
            <label key={k} className="agent-field">
              {profileLabels[k]}
              <textarea
                className="w-full resize-y rounded-xl border border-hairline p-3 leading-relaxed"
                maxLength={4000}
                required
                rows={3}
                value={profile[k]}
                onChange={(e) =>
                  edit({
                    ...plan,
                    profile: { ...profile, [k]: e.target.value },
                  })
                }
              />
            </label>
          ))}
        </div>
      )}
      {tab === 'skills' && (
        <>
          {!data.skills.length && (
            <a className="desk-button justify-self-start" href="/skills/">
              管理技能
            </a>
          )}
          {data.skills.map((row) => {
            const chosen = skills.find((s) => s.id === row.id);
            return (
              <SkillEditor
                key={row.id + !!chosen}
                row={row}
                chosen={chosen}
                charts={data.charts}
                change={(r) => revise(row.id, r)}
              />
            );
          })}
          {skills
            .filter((s) => !data.skills.some((row) => row.id === s.id))
            .map((s) => (
              <div key={s.id} className="lf-ops-row">
                <b>{s.id} · 不可用</b>
                <button
                  className="desk-button"
                  type="button"
                  onClick={() => revise(s.id)}
                >
                  移除
                </button>
              </div>
            ))}
        </>
      )}
      {tab === 'pool' && (
        <>
          <div className="lf-ops-fields">
            <label className="agent-field">
              服务名称
              <input
                value={pool.name}
                required
                maxLength={120}
                onChange={(e) => update({ name: e.target.value })}
              />
            </label>
            <label className="agent-field">
              思考强度
              <select
                value={pool.thinking}
                onChange={(e) =>
                  update({ thinking: e.target.value as typeof pool.thinking })
                }
              >
                {Object.entries(levels).map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            {(['input', 'output'] as const).map((k) => (
              <label key={k} className="agent-field">
                {k === 'input' ? '输入' : '输出'}（积分 / 百万 Token）
                <input
                  type="number"
                  min={0}
                  max={1000000}
                  required
                  value={pool[k]}
                  onChange={(e) => update({ [k]: Number(e.target.value) })}
                />
              </label>
            ))}
          </div>
          {pool.nodes.map((node) => {
            const meta = data.nodes.find((n) => n.id === node.id)!;
            const patch = (change: Partial<typeof node>) => {
              const nodes = pool.nodes.map((n) =>
                n.id === node.id ? { ...n, ...change } : n,
              );
              update({
                nodes,
                primary: nodes.some((n) => n.enabled && n.id === pool.primary)
                  ? pool.primary
                  : (nodes.find((n) => n.enabled)?.id ?? ''),
              });
            };
            return (
              <div
                key={node.id}
                className="lf-ops-fields items-center border-t border-hairline pt-4"
              >
                <div>
                  <b>{meta.name}</b>
                  <div className="desk-muted">
                    {meta.model} {!meta.ready && ' · 缺凭据'}
                  </div>
                </div>
                <div className="lf-ops-actions">
                  <label className="lf-ops-actions">
                    <input
                      type="checkbox"
                      aria-label={meta.name + '启用'}
                      checked={node.enabled}
                      onChange={(e) => patch({ enabled: e.target.checked })}
                    />
                    启用
                  </label>
                  <label className="lf-ops-actions">
                    <input
                      type="radio"
                      aria-label={meta.name + '主节点'}
                      name="primary"
                      disabled={!node.enabled}
                      checked={pool.primary === node.id}
                      onChange={() => update({ primary: node.id })}
                    />
                    主节点
                  </label>
                </div>
                <label className="agent-field">
                  权重
                  <input
                    type="number"
                    min={1}
                    max={1000}
                    required
                    value={node.weight}
                    onChange={(e) =>
                      patch({ weight: e.target.valueAsNumber || 0 })
                    }
                  />
                </label>
                <label className="agent-field">
                  上下文窗口
                  <input
                    type="number"
                    min={8192}
                    max={2000000}
                    value={node.window ?? ''}
                    onChange={(e) =>
                      patch({
                        window: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                  />
                </label>
              </div>
            );
          })}
        </>
      )}
    </>
  );
}

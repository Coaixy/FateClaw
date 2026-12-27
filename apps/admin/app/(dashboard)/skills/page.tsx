'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  CircleDot,
  Compass,
  CloudDownload,
  FilePenLine,
  Flower,
  Grid3X3,
  Hexagon,
  Layers,
  Orbit,
  Plus,
  Puzzle,
  ScrollText,
  Sparkles,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import {
  admin,
  type AdminSkillGlobalConfig,
  type AdminCustomSkillSummary,
} from '@/lib/admin-api';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';
import { PageHeading, Segments } from '@/components/ui/workspace';
import { AdminSearchInput } from '@/components/ui/admin-search';
import { SettingSwitch } from '@/components/ui/setting-switch';
import { SkillTrash } from '@/components/skills/skill-trash';
import { SkillReleaseControl } from '@/components/skills/skill-release-control';
import { toAdminDocumentHref } from '@/lib/admin-navigation';
import { useToast } from '@/lib/use-toast';
import { formatSkillDate, SKILL_STORAGE_META } from '@/lib/skill-storage';

const chartTypes: Record<string, [LucideIcon, string]> = {
  'bazi-paipan': [CalendarDays, '四柱、十神、大运与流年'],
  'iching-paipan': [Layers, '六亲、六神、世应与动爻'],
  'jingzhan-paipan': [ScrollText, '大衍筮法、略筮法与卦爻辞'],
  'meihua-paipan': [Flower, '本卦、互卦、变卦与体用五行'],
  'qimen-paipan': [Grid3X3, '九宫、八门、九星与八神'],
  'liuren-paipan': [Hexagon, '天地盘、四课与三传'],
  'ziwei-paipan': [Orbit, '十二宫、星曜与四化'],
};
type Tab = 'charts' | 'reading';
function origin(skill: AdminCustomSkillSummary) {
  if (skill.import_scope === 'public') return '线上公开';
  return skill.user_id ? '历史技能' : '站点技能';
}
export default function SkillsPage() {
  const [tab, setTab] = useState<Tab>('charts');
  const [charts, setCharts] = useState<AdminSkillGlobalConfig[]>([]);
  const [skills, setSkills] = useState<AdminCustomSkillSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [trashOpen, setTrashOpen] = useState(false);
  const { toast } = useToast();
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [a, b] = await Promise.all([
        admin.globalSkills(),
        admin.customSkills(),
      ]);
      setCharts(a);
      setSkills(b);
      setFilter((f) =>
        f === 'enabled' || b.some((s) => origin(s) === f) ? f : '',
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : '未能读取技能');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (location.hash === '#reading') setTab('reading');
    void load();
  }, [load]);
  async function toggleChart(chart: AdminSkillGlobalConfig, value: boolean) {
    if (busy) return;
    setBusy(chart.dir);
    try {
      await admin.setSkillGlobalEnabled(chart.skill_name, value);
      setCharts((prev) =>
        prev.map((c) =>
          c.dir === chart.dir ? { ...c, globally_enabled: value } : c,
        ),
      );
      toast('success', chart.skill_name + (value ? '已启用' : '已停用'));
    } catch (e) {
      toast('error', e instanceof Error ? e.message : '操作失败');
    } finally {
      setBusy('');
    }
  }
  const reading = tab === 'reading';
  const enabled = reading
    ? skills.filter((s) => s.released_revision_id).length
    : charts.filter((c) => c.globally_enabled).length;
  const matches = skills.filter(
    (s) =>
      (!filter ||
        (filter === 'enabled'
          ? !!s.released_revision_id
          : origin(s) === filter)) &&
      [s.skill_name, s.catalogue_description, origin(s)]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  return (
    <div className="desk-stack">
      <PageHeading
        icon={Puzzle}
        title="技能"
        busy={loading || !!busy}
        onRefresh={load}
      >
        {reading && (
          <>
            <button
              type="button"
              className="desk-button"
              onClick={() => setTrashOpen(true)}
            >
              <Trash2 size={15} />
              回收站
            </button>
            <a
              className="desk-button solid"
              href={toAdminDocumentHref('/skills/detail?new=1')}
            >
              <Plus size={16} />
              新建解读技能
            </a>
          </>
        )}
      </PageHeading>
      {trashOpen && (
        <SkillTrash
          onClose={() => setTrashOpen(false)}
          onRestored={() => {
            void load();
          }}
        />
      )}
      <div className="agent-toolbar">
        <Segments<Tab>
          label="技能类型"
          value={tab}
          options={[
            {
              id: 'charts',
              name: '排盘技能',
              icon: Compass,
              count: charts.length,
            },
            {
              id: 'reading',
              name: '解读技能',
              icon: BookOpen,
              count: skills.length,
            },
          ]}
          onChange={(next) => {
            setTab(next);
            window.history.replaceState(
              null,
              '',
              next === 'reading' ? '#reading' : location.pathname,
            );
          }}
        />
        <span className="agent-state" data-on={enabled > 0}>
          {enabled} 项已启用
        </span>
      </div>
      {error && <AdminAlert tone="error">{error}</AdminAlert>}
      {loading ? (
        <AdminLoadingState />
      ) : reading ? (
        <section className="desk-panel agent-list">
          <header>
            <h2>
              <BookOpen />
              解读技能
            </h2>
            <div className="skill-filters">
              <select
                aria-label="筛选解读技能"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="">全部 · {skills.length}</option>
                <option value="enabled">已启用 · {enabled}</option>
                {[...new Set(skills.map(origin))].map((value) => (
                  <option key={value} value={value}>
                    {value} · {skills.filter((s) => origin(s) === value).length}
                  </option>
                ))}
              </select>
              <AdminSearchInput
                value={search}
                onValueChange={setSearch}
                aria-label="搜索解读技能"
                placeholder="搜索名称或简介"
              />
            </div>
          </header>
          {matches.map((s) => {
            const ready =
              s.storage.state === 'stored' && s.install_status === 'installed';
            const pending =
              s.released_revision_id &&
              s.storage.current_revision_id !== s.released_revision_id;
            return (
              <article key={s.id} className="agent-row">
                <i className="agent-stamp">
                  {s.import_scope ? (
                    <CloudDownload />
                  ) : s.user_id ? (
                    <ScrollText />
                  ) : (
                    <Sparkles />
                  )}
                </i>
                <div className="agent-copy">
                  <h3>
                    <a
                      href={toAdminDocumentHref(
                        '/skills/detail?id=' + encodeURIComponent(s.id),
                      )}
                    >
                      {s.skill_name}
                    </a>
                    <span className="agent-tag">{origin(s)}</span>
                    {pending && (
                      <span className="agent-tag warm">新版待应用</span>
                    )}
                  </h3>
                  {s.catalogue_description && (
                    <p className="line-clamp-2 whitespace-pre-line">
                      {s.catalogue_description}
                    </p>
                  )}
                  <small>
                    {s.user_id ? '原件 ' + s.id.slice(0, 8) + ' · ' : ''}
                    {ready
                      ? s.storage.file_count +
                        ' 个文件 · ' +
                        s.content_length.toLocaleString() +
                        ' 字'
                      : SKILL_STORAGE_META[s.storage.state].label}{' '}
                    · {formatSkillDate(s.updated_at)}
                  </small>
                </div>
                <div className="desk-actions skill-actions">
                  <a
                    className="desk-button"
                    href={toAdminDocumentHref(
                      '/skills/detail?id=' + encodeURIComponent(s.id),
                    )}
                  >
                    <FilePenLine size={15} />
                    {!ready ? '查看' : s.user_id ? '查看与另存' : '编辑'}
                  </a>
                  <SkillReleaseControl
                    skill={s}
                    onDeleted={() => {
                      setSkills((prev) =>
                        prev.filter((row) => row.id !== s.id),
                      );
                      if (
                        filter === origin(s) &&
                        !skills.some(
                          (other) =>
                            other.id !== s.id && origin(other) === filter,
                        )
                      )
                        setFilter('');
                    }}
                    onChanged={(row) =>
                      setSkills((prev) =>
                        prev.map((old) => (old.id === row.id ? row : old)),
                      )
                    }
                  />
                </div>
              </article>
            );
          })}
          {!matches.length && (
            <p className="agent-empty">
              {search || filter
                ? '没有匹配的解读技能'
                : '新建第一项解读技能，写下希望智能体参考的解读方法。'}
            </p>
          )}
        </section>
      ) : (
        <section className="desk-panel agent-list">
          <header>
            <h2>
              <Compass />
              排盘工具
            </h2>
            <span className="desk-muted">对所有用户和智能体生效</span>
          </header>
          {charts.map((c) => {
            const [Icon, desc] = chartTypes[c.dir] ?? [
              CircleDot,
              c.description,
            ];
            return (
              <article className="agent-row" key={c.dir}>
                <i className="agent-stamp" data-muted={!c.globally_enabled}>
                  <Icon />
                </i>
                <div className="agent-copy">
                  <h3>{c.skill_name}</h3>
                  <p>{desc}</p>
                </div>
                <SettingSwitch
                  label={c.skill_name}
                  checked={c.globally_enabled}
                  busy={busy === c.dir}
                  disabled={!!busy}
                  onChange={(v) => void toggleChart(c, v)}
                />
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}

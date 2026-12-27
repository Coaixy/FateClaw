'use client';

import { useEffect, useState } from 'react';
import {
  CalendarDays,
  ChevronDown,
  Coins,
  Layers3,
  MessagesSquare,
  UsersRound,
  Wallet,
  ReceiptText,
  UserRoundCheck,
  ChartColumn,
  LayoutDashboard,
  HandCoins,
} from 'lucide-react';
import { UsageChart } from '@/components/overview/usage-chart';
import { TokenRing } from '@/components/overview/token-ring';
import { admin, type GlobalStats } from '@/lib/admin-api';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';
import { Figures, PageHeading } from '@/components/ui/workspace';

const fmt = (n: number) => n.toLocaleString('zh-CN');
export default function AdminOverviewPage() {
  const [stats, setStats] = useState<GlobalStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [range, setRange] = useState<'7d' | '30d' | 'month' | 'custom'>('30d');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const invalid = range === 'custom' && (!start || !end || start > end);
  useEffect(() => {
    if (invalid) {
      setLoading(false);
      return;
    }
    let disposed = false;
    setLoading(true);
    setError('');
    admin
      .stats({
        rechargeRange: range,
        ...(range === 'custom'
          ? { rechargeStartDate: start, rechargeEndDate: end }
          : {}),
      })
      .then((s) => {
        if (!disposed) setStats(s);
      })
      .catch((e) => {
        if (!disposed) setError(e.message);
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [refresh, range, start, end, invalid]);
  const paid = stats?.recharge_period;
  const payments = paid
    ? [
        { title: '到账积分', icon: Coins, value: paid.total_recharge_coins },
        { title: '成功订单', icon: ReceiptText, value: paid.paid_orders },
        { title: '充值用户', icon: UserRoundCheck, value: paid.paid_users },
        {
          title: '平均每单',
          icon: ChartColumn,
          value: paid.paid_orders
            ? paid.total_recharge_coins / paid.paid_orders
            : 0,
        },
      ]
    : [];
  return (
    <div className="desk-stack overview">
      <PageHeading
        title="数据总览"
        icon={LayoutDashboard}
        busy={loading}
        onRefresh={() => setRefresh((r) => r + 1)}
      >
        <span className="desk-date">
          <CalendarDays size={16} />
          {new Date().toLocaleDateString('zh-CN', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            weekday: 'long',
          })}
        </span>
      </PageHeading>
      {error && <AdminAlert tone="error">{error}</AdminAlert>}
      {!stats && loading && <AdminLoadingState label="正在加载统计" />}
      {stats && (
        <>
          <Figures
            items={[
              {
                icon: UsersRound,
                label: '用户总数',
                value: fmt(stats.total_users),
                sub: '近 7 天新增 ' + fmt(stats.recent_signups_7d) + ' 人',
              },
              {
                icon: MessagesSquare,
                label: '今日消息',
                value: fmt(stats.today_messages),
                sub: '累计 ' + fmt(stats.total_messages) + ' 条',
              },
              {
                icon: Layers3,
                label: '今日 Token',
                value: fmt(stats.today_total_tokens),
                sub: '累计 ' + fmt(stats.total_tokens),
              },
              {
                icon: Wallet,
                label: '今日充值',
                value: fmt(stats.today_recharge_coins),
                unit: '积分',
                sub: '累计 ' + fmt(stats.total_recharge_coins) + ' 积分',
              },
            ]}
          />
          <div className="desk-charts">
            <UsageChart stats={stats} />
            <TokenRing stats={stats} />
          </div>
          <section className="desk-panel desk-revenue">
            <header>
              <h2>
                <HandCoins />
                充值统计
              </h2>
              <label className="period-select">
                <CalendarDays />
                <select
                  aria-label="充值周期"
                  value={range}
                  onChange={(e) => setRange(e.target.value as typeof range)}
                >
                  <option value="7d">近 7 天</option>
                  <option value="30d">近 30 天</option>
                  <option value="month">本月</option>
                  <option value="custom">自定义</option>
                </select>
                <ChevronDown />
              </label>
            </header>
            {range === 'custom' && (
              <div className="desk-dates">
                <input
                  type="date"
                  aria-label="开始日期"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                />
                至
                <input
                  type="date"
                  aria-label="结束日期"
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </div>
            )}
            {invalid ? (
              <p className="text-sm text-muted mt-3">请选择有效的起止日期</p>
            ) : (
              <dl aria-busy={loading}>
                {payments.map(({ title, icon: Icon, value }) => (
                  <div key={title}>
                    <dt>
                      <Icon aria-hidden size={17} />
                      {title}
                    </dt>
                    <dd>
                      {value.toLocaleString('zh-CN', {
                        maximumFractionDigits: 2,
                      })}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
        </>
      )}
    </div>
  );
}

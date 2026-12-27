'use client';

import { BrandSeal } from '@fateclaw/chat-ui/components/brand/brand-marks';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { clearAdminKey } from '@/lib/admin-api';
import type { AdminScope, AdminSession } from '@/lib/admin-api';
import {
  hasAdminScope,
  normalizeAdminPathname,
  replaceAdminDocument,
} from '@/lib/admin-navigation';
import {
  Activity,
  BadgeCheck,
  CircleDot,
  LayoutDashboard,
  Users,
  MessageSquare,
  Megaphone,
  Puzzle,
  ScrollText,
  Bot,
  SlidersHorizontal,
  ChartNoAxesCombined,
  Brain,
  ReceiptText,
  WalletCards,
  LogOut,
  Menu,
  Sun,
  Moon,
  X,
} from 'lucide-react';
import { useState, useEffect } from 'react';
import { useIssueAwaitingCount } from '@/lib/use-issue-awaiting';

const navItems = [
  {
    href: '/system/releases',
    label: '联合发布',
    icon: BadgeCheck,
    requiredScopes: ['admin:*'],
  },
  {
    href: '/operations/quality',
    label: '质量评测',
    icon: BadgeCheck,
    requiredScopes: ['admin:*'],
  },
  {
    href: '/operations/metrics',
    label: '运营数据',
    icon: ChartNoAxesCombined,
    requiredScopes: ['admin:*'],
  },
  {
    href: '/operations',
    label: '异常中心',
    icon: CircleDot,
    requiredScopes: ['admin:*'],
  },
  {
    href: '/system/agent',
    label: 'Agent 设置',
    icon: SlidersHorizontal,
    requiredScopes: ['admin:*'],
  },
  {
    href: '/billing/costs',
    label: '成本分析',
    icon: ChartNoAxesCombined,
    requiredScopes: ['admin:*'],
  },

  {
    href: '/overview',
    label: '总览',
    icon: LayoutDashboard,
    requiredScopes: ['admin:*'],
  },
  {
    href: '/status',
    label: '运行状态',
    icon: Activity,
    requiredScopes: ['admin:*'],
  },
  {
    href: '/billing',
    label: '账单管理',
    icon: ReceiptText,
    requiredScopes: ['admin:*'],
  },
  {
    href: '/users',
    label: '用户管理',
    icon: Users,
    requiredScopes: ['users:read'],
  },
  {
    href: '/messages',
    label: '消息管理',
    icon: MessageSquare,
    requiredScopes: ['messages:read'],
  },
  { href: '/skills', label: '技能', icon: Puzzle, requiredScopes: ['admin:*'] },
  {
    href: '/announcements',
    label: '公告管理',
    icon: Megaphone,
    requiredScopes: ['admin:*'],
  },
  {
    href: '/issues',
    label: '问题与建议',
    icon: CircleDot,
    requiredScopes: ['admin:*'],
  },
  {
    href: '/logs',
    label: '全局日志',
    icon: ScrollText,
    requiredScopes: ['admin:*'],
  },
  {
    href: '/system/models',
    label: '对话模型',
    icon: Bot,
    requiredScopes: ['admin:*'],
  },
  {
    href: '/system/memory',
    label: '长期记忆',
    icon: Brain,
    requiredScopes: ['admin:*'],
  },
  {
    href: '/system/rewards',
    label: '充值配置',
    icon: WalletCards,
    requiredScopes: ['admin:*'],
  },
] satisfies {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  requiredScopes: AdminScope[];
}[];

/**
 * 根据当前管理员 session 的 scopes 渲染可访问的管理菜单。
 */
export function AdminSidebar({ session }: { session: AdminSession }) {
  const visibleNavItems = navItems.filter((item) =>
    item.requiredScopes.some((scope) => hasAdminScope(session.scopes, scope)),
  );
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // The issue API is owner-only, so other roles would only receive 403s from polling.
  const awaiting = useIssueAwaitingCount(session.role === 'owner', pathname);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  const handleLogout = () => {
    clearAdminKey();
    replaceAdminDocument('/');
  };

  const normalizedPathname = normalizeAdminPathname(pathname);

  const [dark, setDark] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    setDark(
      root.classList.contains('dark') ||
        (!root.classList.contains('light') &&
          matchMedia('(prefers-color-scheme: dark)').matches),
    );
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [open]);
  const toggleTheme = () => {
    const next = !dark;
    document.documentElement.classList.toggle('dark', next);
    document.documentElement.classList.toggle('light', !next);
    localStorage.setItem('admin-theme', next ? 'dark' : 'light');
    setDark(next);
  };
  const sections = [
    { name: '工作台', paths: ['/overview', '/operations/metrics'] },
    {
      name: 'AI 能力',
      paths: [
        '/system/releases',
        '/system/agent',
        '/skills',
        '/system/models',
        '/system/memory',
      ],
    },
    {
      name: '业务管理',
      paths: [
        '/users',
        '/messages',
        '/billing',
        '/billing/costs',
        '/system/rewards',
      ],
    },
    {
      name: '运营管理',
      paths: [
        '/operations',
        '/operations/quality',
        '/announcements',
        '/issues',
        '/logs',
      ],
    },
    { name: '系统', paths: ['/status'] },
  ];
  return (
    <>
      <header className="desk-mobile">
        <button
          aria-label="菜单"
          aria-expanded={open}
          onClick={() => setOpen(true)}
        >
          <Menu size={20} />
        </button>
        <span>守义 · 管理后台</span>
      </header>
      {open && <div className="desk-mask" onClick={() => setOpen(false)} />}
      <aside className="desk-sidebar" data-open={open}>
        <div className="desk-brand">
          <BrandSeal className="size-8" />
          <span>守义</span>
          <small>管理后台</small>
          <button
            className="ml-auto lg:hidden"
            aria-label="关闭菜单"
            onClick={() => setOpen(false)}
          >
            <X size={19} />
          </button>
        </div>
        <nav aria-label="管理导航">
          {sections.map(({ name, paths }) => {
            const items = paths
              .map((path) => visibleNavItems.find((i) => i.href === path))
              .filter((i) => !!i);
            return (
              items.length > 0 && (
                <div key={name}>
                  <h2>{name}</h2>
                  {items.map(({ href, icon: Icon, label }) => {
                    const active =
                      normalizedPathname === href ||
                      (href !== '/billing' &&
                        href !== '/operations' &&
                        normalizedPathname.startsWith(href + '/'));
                    const badge = href === '/issues' ? awaiting : 0;
                    return (
                      <Link
                        key={href}
                        href={href}
                        prefetch={false}
                        aria-current={active ? 'page' : undefined}
                        onClick={() => setOpen(false)}
                      >
                        <Icon
                          size={18}
                          strokeWidth={active ? 2 : 1.7}
                          aria-hidden
                        />
                        {label}
                        {badge > 0 && (
                          <span
                            className="desk-count"
                            aria-label={badge + ' 个待官方回复'}
                          >
                            {badge > 99 ? '99+' : badge}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              )
            );
          })}
        </nav>
        <footer>
          <span>
            <BadgeCheck aria-hidden size={16} />
            {session.role === 'owner' ? '站点所有者' : '用户管理员'}
          </span>
          <button
            aria-label={dark ? '切换日景' : '切换夜景'}
            title={dark ? '切换日景' : '切换夜景'}
            onClick={toggleTheme}
          >
            {dark ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <button aria-label="退出管理" title="退出管理" onClick={handleLogout}>
            <LogOut size={17} />
          </button>
        </footer>
      </aside>
    </>
  );
}

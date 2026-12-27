'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  admin,
  formatAdminErrorMessage,
  type AdminUser,
} from '@/lib/admin-api';
import { hasAdminScope, toAdminDocumentHref } from '@/lib/admin-navigation';
import { useAdminSession } from '@/lib/admin-session';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { PageHeading, SidePanel } from '@/components/ui/workspace';
import {
  AdminAlert,
  AdminEmptyState,
  AdminLoadingState,
  AdminPagination,
} from '@/components/ui/admin-states';
import { AdminSearchInput } from '@/components/ui/admin-search';
import { Plus, Users } from 'lucide-react';
import { CreateUserPanel } from '@/components/users/create-user-panel';
import { UserRow, fmt } from '@/components/users/user-row';

const USER_ROLE_OPTIONS: Array<{ value: AdminUser['role']; label: string }> = [
  { value: 'consumer', label: '消费者' },
  { value: 'admin', label: '管理员' },
];

const USER_MANAGER_ROLE_OPTIONS = USER_ROLE_OPTIONS.filter(
  (option) => option.value === 'consumer',
);

function readInitialQueryValue(name: string) {
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.search).get(name) || '';
}

function readInitialPageValue() {
  const value = Number(readInitialQueryValue('page'));
  return Number.isInteger(value) && value > 0 ? value : 1;
}

function replaceUsersQuery(search: string, page: number) {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams();
  const normalizedSearch = search.trim();
  if (normalizedSearch) params.set('search', normalizedSearch);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  window.history.replaceState(
    null,
    '',
    toAdminDocumentHref(`/users${query ? `?${query}` : ''}`),
  );
}

export default function AdminUsersPage() {
  const session = useAdminSession();
  const canManageUsers = hasAdminScope(session.scopes, 'admin:*');
  const canCreateUsers = hasAdminScope(session.scopes, 'users:create');
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(() => readInitialQueryValue('search'));
  // 搜索即时化：输入框即时回显 search，真正驱动服务端重查的是 400ms 防抖后的 debouncedSearch，
  // 保留原查询语义（仍按手机号/ID 服务端查），只把触发时机从「点查询/每次按键」改为停顿后自动触发。
  const debouncedSearch = useDebouncedValue(search, 400);
  const [page, setPage] = useState(readInitialPageValue);
  const [pageSize] = useState(50);
  const [total, setTotal] = useState(0);
  const roleOptions = canManageUsers
    ? USER_ROLE_OPTIONS
    : USER_MANAGER_ROLE_OPTIONS;

  const latest = useRef(0);
  const fetchUsers = useCallback(async () => {
    const requestId = ++latest.current;
    setRefreshing(true);
    setError('');
    try {
      const result = await admin.users({
        page,
        page_size: pageSize,
        q: debouncedSearch,
      });
      if (latest.current !== requestId) return;
      setUsers(result.items);
      setTotal(result.total);
    } catch (err) {
      if (latest.current === requestId)
        setError(formatAdminErrorMessage(err, '加载失败'));
    } finally {
      if (latest.current === requestId) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [page, pageSize, debouncedSearch]);

  // 防抖后的搜索词变化时回到第 1 页；首跑跳过以免清掉深链中的 ?page=N
  const didMountSearchReset = useRef(false);
  useEffect(() => {
    if (!didMountSearchReset.current) {
      didMountSearchReset.current = true;
      return;
    }
    setPage(1);
  }, [debouncedSearch]);

  useEffect(() => {
    replaceUsersQuery(debouncedSearch, page);
  }, [page, debouncedSearch]);

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);

  const [creating, setCreating] = useState(false);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  if (loading) {
    return <AdminLoadingState label="加载用户中" />;
  }

  if (error) {
    return (
      <div className="space-y-3 py-20">
        <AdminAlert tone="error">{error}</AdminAlert>
        <button
          type="button"
          onClick={fetchUsers}
          className="mx-auto block cursor-pointer text-[13px] text-muted hover:text-ink"
        >
          重试
        </button>
      </div>
    );
  }

  return (
    <div className="desk-stack">
      <PageHeading
        title="用户管理"
        icon={Users}
        busy={refreshing}
        onRefresh={() => void fetchUsers()}
      >
        {canCreateUsers && (
          <button
            className="desk-button solid"
            onClick={() => setCreating(true)}
          >
            <Plus size={15} />
            添加用户
          </button>
        )}
      </PageHeading>
      {creating && canCreateUsers && (
        <SidePanel title="添加用户" onClose={() => setCreating(false)}>
          <CreateUserPanel
            roleOptions={roleOptions}
            onCreated={async () => {
              setCreating(false);
              await fetchUsers();
            }}
          />
        </SidePanel>
      )}
      <div className="desk-panel">
        <div className="desk-bar">
          <AdminSearchInput
            value={search}
            onValueChange={setSearch}
            aria-label="搜索用户"
            placeholder="搜索手机号或用户 ID"
          />
          <span className="desk-muted ml-auto">
            {search ? '匹配' : '共'} {total.toLocaleString()} 位用户
          </span>
        </div>
        <div className="desk-user-line desk-columns">
          <span>用户 / ID</span>
          <span>注册时间</span>
          <span>可用余额</span>
          <span>累计消息</span>
          <span>总 Token</span>
        </div>
        {users.length === 0 ? (
          <AdminEmptyState
            icon={Users}
            title={search ? '无匹配用户' : '暂无用户'}
          />
        ) : (
          <div>
            {users.map((user) => (
              <UserRow
                key={user.id}
                user={user}
                canManageUsers={canManageUsers}
                onRefresh={fetchUsers}
              />
            ))}
          </div>
        )}
        <div className="desk-page">
          <AdminPagination
            rangeLabel={`本页 ${users.length} 人`}
            pageLabel={`${fmt(page)} / ${fmt(totalPages)}`}
            canPrevious={page > 1}
            canNext={page < totalPages}
            disabled={refreshing}
            onPrevious={() => setPage((value) => Math.max(1, value - 1))}
            onNext={() => setPage((value) => Math.min(totalPages, value + 1))}
          />
        </div>
      </div>
    </div>
  );
}

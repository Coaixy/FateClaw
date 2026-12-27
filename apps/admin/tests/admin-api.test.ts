import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { admin, adminLogs, clearAdminKey, setAdminKey } from '@/lib/admin-api';

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();

  get length() {
    return this.values.size;
  }

  clear() {
    this.values.clear();
  }

  getItem(key: string) {
    return this.values.get(key) ?? null;
  }

  key(index: number) {
    return Array.from(this.values.keys())[index] ?? null;
  }

  removeItem(key: string) {
    this.values.delete(key);
  }

  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}

describe('admin API additions', () => {
  let sessionStorage: MemoryStorage;
  let localStorage: MemoryStorage;

  beforeEach(() => {
    sessionStorage = new MemoryStorage();
    localStorage = new MemoryStorage();
    vi.stubGlobal('window', {
      sessionStorage,
      localStorage,
    });
    setAdminKey('owner-test-key');
  });

  afterEach(() => {
    clearAdminKey();
    vi.unstubAllGlobals();
  });

  test('moves a specific revision to the owner trash and restores by stable ID', async () => {
    const request = vi.fn(
      async () =>
        new Response('{}', { headers: { 'content-type': 'application/json' } }),
    );
    vi.stubGlobal('fetch', request);
    await admin.deleteSkill('a/b', 'current');
    await admin.deletedSkills();
    await admin.restoreSkill('a/b');
    expect(request).toHaveBeenCalledWith(
      '/api/admin/skills/custom/a%2Fb',
      expect.objectContaining({
        method: 'DELETE',
        body: JSON.stringify({ revision_id: 'current' }),
      }),
    );
    expect(request).toHaveBeenCalledWith(
      '/api/admin/skills/trash',
      expect.anything(),
    );
    expect(request).toHaveBeenCalledWith(
      '/api/admin/skills/custom/a%2Fb/restore',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  test('loads only the opened model key and bypasses the browser cache', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ api_key: 'example', revision: 7 }), {
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    expect(await admin.modelKey('node 1')).toEqual({
      api_key: 'example',
      revision: 7,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/system-config/model/node%201/key',
      expect.objectContaining({
        cache: 'no-store',
        headers: { 'X-Admin-Key': 'owner-test-key' },
      }),
    );
  });

  test('queries global conversation logs with independent server-side filters', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('[]', { headers: { 'content-type': 'application/json' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await adminLogs.list({
      q: 'model / one',
      source: 'tools',
      limit: 21,
      offset: 20,
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/logs?q=model+%2F+one&source=tools&limit=21&offset=20',
      expect.anything(),
    );
  });

  test('userBalanceGrants 拼接正确路径', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify([]), {
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await admin.userBalanceGrants('user123', { limit: 20 });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/users/user123/balance/grants?limit=20',
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-Admin-Key': 'owner-test-key',
        }),
      }),
    );
  });

  test('reconcileBillingReservations 使用 POST 请求', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ released: 1, requestIds: ['req_1'] }), {
          headers: { 'content-type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await admin.reconcileBillingReservations({
      stale_ms: 3_600_000,
      limit: 50,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/billing/reconcile',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ stale_ms: 3_600_000, limit: 50 }),
        headers: expect.objectContaining({
          'X-Admin-Key': 'owner-test-key',
          'Content-Type': 'application/json',
        }),
      }),
    );
  });
});

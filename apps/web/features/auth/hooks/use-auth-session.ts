'use client';

import { useCallback, useEffect, useState } from 'react';

import { authApi, User } from '@/features/auth/api';
import {
  getAuthTokenSnapshot,
  isAuthTokenSnapshotCurrent,
  removeAuthToken,
} from '@/lib/auth-scoped-cache';
import { ApiError } from '@/lib/http/client';

export function useAuthSession() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const token = getAuthTokenSnapshot();
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }

    try {
      const nextUser = await authApi.me();
      if (!isAuthTokenSnapshotCurrent(token)) {
        setLoading(false);
        return;
      }
      setUser(nextUser);
      setLoading(false);
      return;
    } catch (err) {
      if (!isAuthTokenSnapshotCurrent(token)) {
        setLoading(false);
        return;
      }
      if (err instanceof ApiError && err.status === 401) {
        removeAuthToken();
        setUser(null);
        setLoading(false);
        return;
      }

      console.warn('Failed to verify auth:', err);
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { user, setUser, loading, refresh };
}

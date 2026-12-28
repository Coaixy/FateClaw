'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ModelSettingsOverviewDto } from '@fateclaw/contracts/model-settings';
import type { ChatSessionDto } from '@fateclaw/contracts/chat';
import { modelSettingsApi } from './api';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';

export function useChatService(args: {
  userId?: string;
  sessionId?: string;
  session?: ChatSessionDto;
}) {
  const { t } = useI18n();
  const [overview, setOverview] = useState<ModelSettingsOverviewDto | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const version = useRef(0);
  const currentUser = useRef(args.userId);
  currentUser.current = args.userId;
  const currentT = useRef(t);
  currentT.current = t;
  const refresh = useCallback(async () => {
    const current = ++version.current;
    if (!args.userId) {
      setOverview(null);
      setError('');
      setBusy(false);
      return;
    }
    setBusy(true);
    try {
      const data = await modelSettingsApi.overview();
      if (current === version.current && currentUser.current === args.userId) {
        setOverview(data);
        setError('');
      }
    } catch {
      if (current === version.current && currentUser.current === args.userId)
        setError(currentT.current('modelChoice.loadFailed'));
    } finally {
      if (current === version.current) setBusy(false);
    }
  }, [args.userId]);
  useEffect(() => {
    setOverview(null);
    void refresh();
    return () => {
      version.current += 1;
    };
  }, [refresh]);
  return {
    overview,
    busy,
    error,
    refresh,
    blocked: Boolean(
      args.userId &&
      (busy || !overview?.model || (args.sessionId && !args.session)),
    ),
  };
}

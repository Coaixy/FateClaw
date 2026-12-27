'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ModelSettingsOverviewDto } from '@fateclaw/contracts/model-settings';
import type { ChatSessionDto } from '@fateclaw/contracts/chat';
import { modelSettingsApi } from './api';
import { useI18n } from '@/lib/i18n';

export function useChatService(args: {
  userId?: string;
  sessionId?: string;
  session?: ChatSessionDto;
  sending: boolean;
  onSessionChange: (id: string, session: Partial<ChatSessionDto>) => void;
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
  const mutationUser = useRef<string | undefined>(undefined);
  // Check availability on entry or explicit retry. The API resolves the current
  // metered service and prices again when it admits each turn.
  const refresh = useCallback(async () => {
    if (args.userId && mutationUser.current === args.userId) return;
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
  const poolKey = args.session?.model_pool_key ?? 'official';
  const confirmMetered = async () => {
    if (
      busy ||
      args.sending ||
      !args.userId ||
      mutationUser.current === args.userId
    )
      return;
    if (!args.session || poolKey !== 'benefit') return;
    const userId = args.userId;
    mutationUser.current = userId;
    const current = ++version.current;
    setBusy(true);
    setError('');
    try {
      const data = await modelSettingsApi.confirmMetered(args.session.id);
      if (currentUser.current !== userId) return;
      if (args.session)
        args.onSessionChange(args.session.id, { model_pool_key: 'official' });
      if (current !== version.current) return;
      setOverview(data);
    } catch (cause) {
      if (current === version.current)
        setError(
          cause instanceof Error ? cause.message : t('modelChoice.saveFailed'),
        );
    } finally {
      if (mutationUser.current === userId) mutationUser.current = undefined;
      if (current === version.current) setBusy(false);
    }
  };
  // Require explicit consent before changing a historical session's billing.
  const unavailable = poolKey === 'benefit';
  return {
    overview,
    poolKey,
    busy,
    error,
    refresh,
    confirmMetered,
    blocked: Boolean(
      args.userId &&
      (busy ||
        !overview ||
        (poolKey === 'official' && !overview.model) ||
        unavailable ||
        (args.sessionId && !args.session)),
    ),
  };
}

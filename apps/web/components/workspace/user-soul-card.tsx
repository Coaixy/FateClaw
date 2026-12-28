'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Loader2, Save, Sparkles, ToggleLeft, ToggleRight } from 'lucide-react';

import { profileApi } from '@/features/profile/api';
import { ApiError } from '@/lib/http/client';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { useToast } from '@fateclaw/chat-ui/lib/use-toast';

interface SoulStatus {
  loading: boolean;
  saving: boolean;
  savingEditEnabled: boolean;
  error: string;
}

type SoulStatusAction =
  | { type: 'loadStart' }
  | { type: 'loadEnd' }
  | { type: 'saveStart' }
  | { type: 'saveEnd' }
  | { type: 'toggleStart' }
  | { type: 'toggleEnd' }
  | { type: 'error'; message: string };

function soulStatusReducer(
  state: SoulStatus,
  action: SoulStatusAction,
): SoulStatus {
  switch (action.type) {
    case 'loadStart':
      return { ...state, loading: true, error: '' };
    case 'loadEnd':
      return { ...state, loading: false };
    case 'saveStart':
      return { ...state, saving: true, error: '' };
    case 'saveEnd':
      return { ...state, saving: false };
    case 'toggleStart':
      return { ...state, savingEditEnabled: true, error: '' };
    case 'toggleEnd':
      return { ...state, savingEditEnabled: false };
    case 'error':
      return { ...state, error: action.message };
  }
}

export function UserSoulCard() {
  const { toast } = useToast();
  const { formatNumber, t } = useI18n();
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [baseHash, setBaseHash] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [editEnabled, setEditEnabled] = useState(true);
  const [status, statusDispatch] = useReducer(soulStatusReducer, {
    loading: true,
    saving: false,
    savingEditEnabled: false,
    error: '',
  });
  const { loading, saving, savingEditEnabled, error } = status;
  const dirty = content !== savedContent;
  const alive = useRef(true);
  const read = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);

  const loadSoul = useCallback(async () => {
    if (mutation.current) return;
    read.current?.abort();
    const controller = new AbortController();
    read.current = controller;
    statusDispatch({ type: 'loadStart' });
    try {
      const result = await profileApi.getUserSoul(controller.signal);
      if (controller.signal.aborted) return;
      setContent(result.content);
      setSavedContent(result.content);
      setEditEnabled(result.edit_enabled);
      const hash =
        result.sha256 && /^[a-f0-9]{64}$/i.test(result.sha256)
          ? result.sha256
          : null;
      setBaseHash(hash);
      setConflict(false);
      if (!hash)
        statusDispatch({
          type: 'error',
          message: t('pages.persona.versionUnavailable'),
        });
    } catch (err) {
      if (controller.signal.aborted) return;
      statusDispatch({
        type: 'error',
        message:
          err instanceof Error ? err.message : t('pages.persona.loadFailed'),
      });
    } finally {
      if (!controller.signal.aborted) statusDispatch({ type: 'loadEnd' });
    }
  }, [t]);

  useEffect(() => {
    alive.current = true;
    void loadSoul();
    return () => {
      alive.current = false;
      read.current?.abort();
      mutation.current?.abort();
    };
  }, [loadSoul]);

  const saveSoul = async () => {
    if (
      !dirty ||
      saving ||
      loading ||
      !baseHash ||
      conflict ||
      mutation.current
    )
      return;
    const submitted = content;
    const controller = new AbortController();
    mutation.current = controller;
    statusDispatch({ type: 'saveStart' });
    try {
      const result = await profileApi.updateUserSoul(
        submitted,
        baseHash,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (!/^[a-f0-9]{64}$/i.test(result.sha256)) {
        setBaseHash(null);
        throw new Error(t('pages.persona.versionUnavailable'));
      }
      setBaseHash(result.sha256);
      setSavedContent(submitted);
      toast('success', t('pages.persona.saved'));
    } catch (err) {
      if (controller.signal.aborted) return;
      const changed = err instanceof ApiError && err.status === 409;
      setConflict(changed);
      statusDispatch({
        type: 'error',
        message: changed
          ? t('pages.persona.conflict')
          : err instanceof Error
            ? err.message
            : t('pages.persona.saveFailed'),
      });
    } finally {
      mutation.current = null;
      if (alive.current) statusDispatch({ type: 'saveEnd' });
    }
  };

  const toggleEditEnabled = async () => {
    if (loading || saving || savingEditEnabled || mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    const nextValue = !editEnabled;
    setEditEnabled(nextValue);
    statusDispatch({ type: 'toggleStart' });
    try {
      await profileApi.updateUserSoulEditEnabled(nextValue, controller.signal);
      if (controller.signal.aborted) return;
      toast(
        'success',
        nextValue
          ? t('pages.persona.editEnabledToast')
          : t('pages.persona.editDisabledToast'),
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      setEditEnabled(!nextValue);
      statusDispatch({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : t('pages.persona.editToggleFailed'),
      });
    } finally {
      mutation.current = null;
      if (alive.current) statusDispatch({ type: 'toggleEnd' });
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[14px] font-semibold">
            <Sparkles size={15} className="text-primary" />
            {t('pages.persona.soulTitle')}
          </div>
          <p className="mt-1 text-[12px] leading-5 text-muted">
            {t('pages.persona.soulDescription')}
          </p>
        </div>
        <div className="flex shrink-0 flex-col gap-2 sm:items-end">
          <button
            type="button"
            onClick={() => void toggleEditEnabled()}
            disabled={loading || !baseHash || saving || savingEditEnabled}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-hairline bg-surface-card/70 px-3 text-sm active:bg-surface-soft focus-visible:ring-2 focus-visible:ring-primary font-medium text-ink transition-colors hover:border-primary/45 disabled:cursor-not-allowed disabled:opacity-45"
            role="switch"
            aria-checked={editEnabled}
          >
            {savingEditEnabled ? (
              <Loader2 size={16} className="animate-spin text-primary" />
            ) : editEnabled ? (
              <ToggleRight size={20} className="text-primary" />
            ) : (
              <ToggleLeft size={20} className="text-muted" />
            )}
            {editEnabled
              ? t('pages.persona.editEnabled')
              : t('pages.persona.editDisabled')}
          </button>
          <button
            type="button"
            onClick={() => void saveSoul()}
            disabled={
              !dirty ||
              !baseHash ||
              conflict ||
              loading ||
              saving ||
              savingEditEnabled
            }
            className="inline-flex min-h-11 items-center hover:brightness-110 active:brightness-95 focus-visible:ring-2 focus-visible:ring-primary justify-center gap-2 rounded-lg bg-primary px-4 text-[13px] font-semibold text-on-primary disabled:cursor-not-allowed disabled:opacity-45"
          >
            {saving ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Save size={14} />
            )}
            {t('pages.persona.deploy')}
          </button>
        </div>
      </div>

      {loading ? (
        <div
          role="status"
          aria-label={t('common.loading')}
          className="h-[220px] rounded-xl border border-hairline/50 bg-surface-card/50 animate-pulse"
        />
      ) : (
        <div className="relative">
          <textarea
            aria-label={t('pages.persona.soulTitle')}
            value={content}
            disabled={saving || !baseHash}
            maxLength={50000}
            onChange={(event) => setContent(event.target.value)}
            className="h-[220px] w-full resize-y rounded-xl border border-hairline bg-surface-card/70 px-3.5 py-3 text-base leading-[1.7] text-ink transition-colors focus:border-primary/60 focus:bg-surface-card/90 focus-visible:ring-2 focus-visible:ring-primary"
            placeholder={t('pages.persona.placeholder')}
            spellCheck={false}
          />
        </div>
      )}

      <div className="flex flex-col gap-1 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
        <span
          role={error || conflict ? 'alert' : undefined}
          className={error || conflict ? 'text-error' : ''}
        >
          {(conflict ? t('pages.persona.conflict') : error) ||
            (dirty ? t('pages.persona.dirty') : t('pages.persona.synced'))}
        </span>
        <span className="font-mono">
          {t('pages.persona.chars', { count: formatNumber(content.length) })}
        </span>
      </div>
      {(conflict || !baseHash) && !loading && (
        <button
          type="button"
          disabled={saving || savingEditEnabled}
          onClick={() => void loadSoul()}
          className="min-h-11 hover:bg-surface-soft active:brightness-95 focus-visible:ring-2 focus-visible:ring-primary rounded-lg border border-hairline px-3 text-[12px] text-primary disabled:opacity-40"
        >
          {t('pages.persona.loadLatest')}
        </button>
      )}
    </div>
  );
}

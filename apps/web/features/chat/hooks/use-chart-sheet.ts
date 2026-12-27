'use client';
import { useEffect, useReducer, useState } from 'react';
import { paipanApi, type PaipanCatalogItem } from '@/features/paipan/api';
import type { GuestPreview } from '../login-handoff';
import type { OriginalBoardDto } from '@fateclaw/contracts/chat';
import { useToast } from '@/lib/use-toast';
import { useI18n } from '@/lib/i18n';
type PaipanSheetMode = 'pre-chat' | 'current-session';
function scheduleIdleTask(task: () => void) {
  if (typeof window === 'undefined') {
    return () => {};
  }
  const browserWindow = window as Window &
    typeof globalThis & {
      requestIdleCallback?: (
        callback: () => void,
        options?: { timeout: number },
      ) => number;
      cancelIdleCallback?: (handle: number) => void;
    };

  if (browserWindow.requestIdleCallback) {
    const idleId = browserWindow.requestIdleCallback(() => task(), {
      timeout: 1200,
    });
    return () => browserWindow.cancelIdleCallback?.(idleId);
  }

  const timeoutId = browserWindow.setTimeout(task, 250);
  return () => browserWindow.clearTimeout(timeoutId);
}

// ===== 术数目录状态 =====
// 目录列表与加载态由 AI Chat 统一拉取、成组变化。
type PaipanCatalogState = {
  items: PaipanCatalogItem[];
  loading: boolean;
};

type PaipanCatalogAction =
  | { type: 'load' }
  | { type: 'success'; items: PaipanCatalogItem[] }
  | { type: 'error' };

const INITIAL_PAIPAN_CATALOG_STATE: PaipanCatalogState = {
  items: [],
  loading: false,
};

function paipanCatalogReducer(
  state: PaipanCatalogState,
  action: PaipanCatalogAction,
): PaipanCatalogState {
  switch (action.type) {
    case 'load':
      return { items: [], loading: true };
    case 'success':
      return { items: action.items, loading: false };
    case 'error':
      return { items: [], loading: false };
    default:
      return state;
  }
}

// ===== 排盘弹层开合配置 =====
// 弹层模式、预选术数、是否锁定术数、版本来源 总是被同一个打开/关闭动作整体改写。
type PaipanSheetConfigState = {
  revision?: OriginalBoardDto;
  recovered?: GuestPreview;
  mode: PaipanSheetMode | null;
  skill: string | null;
  lockSkill: boolean;
};

type PaipanSheetConfigAction =
  | { type: 'openPreChat'; skill?: string; recovered?: GuestPreview }
  | { type: 'openCurrentSession'; skill?: string; revision?: OriginalBoardDto }
  | { type: 'close' };

const INITIAL_PAIPAN_SHEET_CONFIG_STATE: PaipanSheetConfigState = {
  mode: null,
  skill: null,
  lockSkill: false,
};

export function paipanSheetConfigReducer(
  _state: PaipanSheetConfigState,
  action: PaipanSheetConfigAction,
): PaipanSheetConfigState {
  switch (action.type) {
    case 'openPreChat':
      return {
        mode: 'pre-chat',
        recovered: action.recovered,
        skill: action.skill ?? null,
        lockSkill: Boolean(action.skill),
      };
    case 'openCurrentSession':
      return {
        mode: 'current-session',
        revision: action.revision,
        skill: action.skill ?? null,
        lockSkill: Boolean(action.skill),
      };
    case 'close':
      return INITIAL_PAIPAN_SHEET_CONFIG_STATE;
  }
}

export function useChartSheet(userId?: string) {
  const { toast } = useToast();
  const { t } = useI18n();
  const [reload, setReload] = useState(0);
  const [paipanSheetConfig, dispatchPaipanSheetConfig] = useReducer(
    paipanSheetConfigReducer,
    INITIAL_PAIPAN_SHEET_CONFIG_STATE,
  );
  // 术数目录列表与加载态。
  const [paipanCatalogState, dispatchPaipanCatalog] = useReducer(
    paipanCatalogReducer,
    INITIAL_PAIPAN_CATALOG_STATE,
  );
  useEffect(() => {
    let cancelled = false;
    dispatchPaipanCatalog({ type: 'load' });

    const cancelIdleTask = scheduleIdleTask(() => {
      if (cancelled) return;

      // 术数目录由 AI Chat 统一加载，避免空态入口和排盘弹层各自重复请求。
      void paipanApi
        .catalog()
        .then((items) => {
          if (cancelled) return;
          // success/error 各自把 loading 落定为 false（原 finally 的职责合并进来）。
          dispatchPaipanCatalog({ type: 'success', items });
        })
        .catch((error) => {
          if (cancelled) return;
          dispatchPaipanCatalog({ type: 'error' });
          toast(
            'error',
            error instanceof Error
              ? error.message
              : t('aiChat.loadPaipanFailed'),
          );
        });
    });

    return () => {
      cancelled = true;
      cancelIdleTask();
    };
  }, [t, toast, reload, userId]);

  return {
    paipanSheetConfig,
    dispatchPaipanSheetConfig,
    paipanCatalogState,
    reloadCatalog: () => setReload((n) => n + 1),
  };
}

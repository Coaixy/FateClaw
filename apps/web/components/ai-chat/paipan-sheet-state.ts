import type {
  PaipanCatalogItem,
  PaipanPreviewResponse,
} from '@/features/paipan/api';
import { PAIPAN_SHEET_HELPERS } from './paipan-sheet-helpers';

const { buildInitialDraftForSkill, setValueAtPath } = PAIPAN_SHEET_HELPERS;

// The sheet owns the draft and its preview so editing cannot commit an obsolete chart.
type PaipanSheetState = {
  selectedSkill: string;
  selectedClientId: string | null;
  draft: Record<string, unknown>;
  previewResult: PaipanPreviewResponse | null;
  drafts: Record<
    string,
    {
      draft: Record<string, unknown>;
      clientId: string | null;
      advancedOpen: boolean;
    }
  >;
  submitting: boolean;
  advancedOpen: boolean;
};

type PaipanSheetAction =
  | { type: 'pick'; item?: PaipanCatalogItem }
  | { type: 'changeDraft'; path: string[]; value: unknown }
  | {
      type: 'changeManyDraft';
      changes: Array<{ path: string[]; value: unknown }>;
    }
  | {
      type: 'selectClient';
      clientId: string | null;
      changes?: Array<{ path: string[]; value: unknown }>;
    }
  | { type: 'previewSuccess'; result: PaipanPreviewResponse }
  | { type: 'setSubmitting'; value: boolean }
  | { type: 'toggleAdvanced' }
  | { type: 'editInput' }
  | { type: 'reset' };

export const INITIAL_PAIPAN_SHEET_STATE: PaipanSheetState = {
  selectedSkill: '',
  selectedClientId: null,
  draft: {},
  previewResult: null,
  drafts: {},
  submitting: false,
  advancedOpen: false,
};

// Reset preview metadata together whenever its source input changes.
const PREVIEW_RESET = {
  previewResult: null,
} as const;

export function paipanSheetReducer(
  state: PaipanSheetState,
  action: PaipanSheetAction,
): PaipanSheetState {
  switch (action.type) {
    case 'pick': {
      // Keep each system's form local to the open dialog. Previews are
      // never reused as input across systems or across conversation changes.
      const drafts = { ...state.drafts };
      if (state.selectedSkill)
        drafts[state.selectedSkill] = {
          draft: state.draft,
          clientId: state.selectedClientId,
          advancedOpen: state.advancedOpen,
        };
      const item = action.item;
      if (!item) return { ...INITIAL_PAIPAN_SHEET_STATE, drafts };
      const saved = drafts[item.skill];
      const draft =
        saved?.draft ?? buildInitialDraftForSkill(item.skill, item.parameters);
      if (!saved && item.skill === 'iching-paipan') draft.method = 'three';
      return {
        ...INITIAL_PAIPAN_SHEET_STATE,
        selectedSkill: item.skill,
        selectedClientId: saved?.clientId ?? null,
        advancedOpen: saved?.advancedOpen ?? false,
        draft,
        drafts,
      };
    }
    case 'changeDraft':
      // 用户改单个字段：复位预览并写回草稿对应路径。
      return {
        ...state,
        ...PREVIEW_RESET,
        draft: setValueAtPath(state.draft, action.path, action.value),
      };
    case 'changeManyDraft':
      return {
        ...state,
        ...PREVIEW_RESET,
        draft: action.changes.reduce(
          (nextDraft, change) =>
            setValueAtPath(nextDraft, change.path, change.value),
          state.draft,
        ),
      };
    case 'selectClient': {
      // A client change always invalidates the previous preview.
      const next: PaipanSheetState = {
        ...state,
        ...PREVIEW_RESET,
        selectedClientId: action.clientId,
      };
      if (action.changes && action.changes.length > 0) {
        return {
          ...next,
          draft: action.changes.reduce(
            (nextDraft, change) =>
              setValueAtPath(nextDraft, change.path, change.value),
            next.draft,
          ),
        };
      }
      return next;
    }
    case 'previewSuccess':
      return {
        ...state,
        previewResult: action.result,
      };
    case 'editInput':
      return { ...state, ...PREVIEW_RESET };
    case 'setSubmitting':
      return { ...state, submitting: action.value };
    case 'toggleAdvanced':
      return { ...state, advancedOpen: !state.advancedOpen };
    case 'reset':
      return INITIAL_PAIPAN_SHEET_STATE;
    default:
      return state;
  }
}

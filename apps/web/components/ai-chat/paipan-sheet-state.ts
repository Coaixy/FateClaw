import type {
  PaipanCatalogItem,
  PaipanPreviewResponse,
} from '@/features/paipan/api';
import type { PaipanFlowChange } from './paipan-flows';
import { PAIPAN_SHEET_HELPERS } from './paipan-sheet-helpers';

const { buildInitialDraftForSkill, setValueAtPath } = PAIPAN_SHEET_HELPERS;

type PaipanSheetState = {
  selectedSkill: string;
  draft: Record<string, unknown>;
  previewResult: PaipanPreviewResponse | null;
  previewError?: string;
  drafts: Record<
    string,
    {
      draft: Record<string, unknown>;
      advancedOpen: boolean;
    }
  >;
  submitting: boolean;
  advancedOpen: boolean;
};

type PaipanSheetAction =
  | {
      type: 'pick';
      item?: PaipanCatalogItem;
      preferences?: Record<string, unknown>;
    }
  | { type: 'changeDraft'; changes: PaipanFlowChange[] }
  | { type: 'previewSuccess'; result: PaipanPreviewResponse }
  | { type: 'previewFailed'; message: string }
  | { type: 'setSubmitting'; value: boolean }
  | { type: 'toggleAdvanced' }
  | { type: 'editInput' }
  | { type: 'reset' };

export const INITIAL_PAIPAN_SHEET_STATE: PaipanSheetState = {
  selectedSkill: '',
  draft: {},
  previewResult: null,
  drafts: {},
  submitting: false,
  advancedOpen: false,
};

const PREVIEW_RESET = {
  previewResult: null,
  previewError: undefined,
} as const;

export function paipanSheetReducer(
  state: PaipanSheetState,
  action: PaipanSheetAction,
): PaipanSheetState {
  switch (action.type) {
    case 'pick': {
      const drafts = { ...state.drafts };
      if (state.selectedSkill)
        drafts[state.selectedSkill] = {
          draft: state.draft,
          advancedOpen: state.advancedOpen,
        };
      const item = action.item;
      if (!item) return { ...INITIAL_PAIPAN_SHEET_STATE, drafts };
      const saved = drafts[item.skill];
      const draft = saved?.draft ?? {
        ...buildInitialDraftForSkill(item.skill, item.parameters),
        ...action.preferences,
      };
      return {
        ...INITIAL_PAIPAN_SHEET_STATE,
        selectedSkill: item.skill,
        advancedOpen: saved?.advancedOpen ?? false,
        draft,
        drafts,
      };
    }
    case 'changeDraft':
      return {
        ...state,
        ...PREVIEW_RESET,
        draft: action.changes.reduce(
          (nextDraft, change) =>
            setValueAtPath(nextDraft, change.path, change.value),
          state.draft,
        ),
      };
    case 'previewSuccess':
      return {
        ...state,
        previewError: undefined,
        previewResult: action.result,
      };
    case 'previewFailed':
      return { ...state, previewError: action.message };
    case 'editInput':
      return { ...state, ...PREVIEW_RESET };
    case 'setSubmitting':
      return {
        ...state,
        submitting: action.value,
        previewError: action.value ? undefined : state.previewError,
      };
    case 'toggleAdvanced':
      return { ...state, advancedOpen: !state.advancedOpen };
    case 'reset':
      return INITIAL_PAIPAN_SHEET_STATE;
    default:
      return state;
  }
}

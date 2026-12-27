'use client';
import {
  type ClipboardEvent,
  type Dispatch,
  type SetStateAction,
  useCallback,
  useReducer,
} from 'react';
import {
  shouldPromptForPastedBoard,
  type UnsentPastedBoard,
} from '../pasted-board-input';
type PasteChoiceSelection = {
  readonly start: number;
  readonly end: number;
};
type PastedBoardDraftSource = 'composer' | 'paste' | 'manual';
// ===== 粘贴成盘弹层草稿 =====
// 草稿内容、弹层开合、草稿来源在打开弹层时一起写入；来源决定提交后是否清空输入框。
type PastedBoardState = {
  draft: string;
  sheetOpen: boolean;
  draftSource: PastedBoardDraftSource;
  retained?: UnsentPastedBoard;
};

type PastedBoardAction =
  | { type: 'open'; draft: string; source: PastedBoardDraftSource }
  | {
      type: 'close';
      sheet?: PastedBoardState;
      retained?: UnsentPastedBoard;
    };

const INITIAL_PASTED_BOARD_STATE: PastedBoardState = {
  draft: '',
  sheetOpen: false,
  draftSource: 'manual',
};

export function pastedBoardReducer(
  state: PastedBoardState,
  action: PastedBoardAction,
): PastedBoardState {
  switch (action.type) {
    case 'open':
      if (state.retained && action.source === 'composer')
        return { ...state, sheetOpen: true };
      return {
        draft: action.draft,
        sheetOpen: true,
        draftSource: action.source,
      };
    case 'close':
      if (action.sheet && action.sheet !== state) return state;
      return action.retained
        ? { ...state, sheetOpen: false, retained: action.retained }
        : INITIAL_PASTED_BOARD_STATE;
    default:
      return state;
  }
}

// ===== 粘贴选择气泡 =====
// 用户在输入框粘贴疑似排盘文本时，记录候选文本与原选区，供"作为盘面/作为消息"二选一。
type PasteChoiceState = {
  text: string;
  selection: PasteChoiceSelection | null;
};

type PasteChoiceAction =
  | { type: 'prompt'; text: string; selection: PasteChoiceSelection }
  | { type: 'clear' };

const INITIAL_PASTE_CHOICE_STATE: PasteChoiceState = {
  text: '',
  selection: null,
};

function pasteChoiceReducer(
  state: PasteChoiceState,
  action: PasteChoiceAction,
): PasteChoiceState {
  switch (action.type) {
    case 'prompt':
      return { text: action.text, selection: action.selection };
    case 'clear':
      return INITIAL_PASTE_CHOICE_STATE;
    default:
      return state;
  }
}

export function usePastedBoard(setInput: Dispatch<SetStateAction<string>>) {
  const [pastedBoardSheet, dispatchPastedBoard] = useReducer(
    pastedBoardReducer,
    INITIAL_PASTED_BOARD_STATE,
  );
  const [pasteChoice, dispatchPasteChoice] = useReducer(
    pasteChoiceReducer,
    INITIAL_PASTE_CHOICE_STATE,
  );
  const openPastedBoardSheet = useCallback(
    (content = '', source: PastedBoardDraftSource = 'manual') => {
      dispatchPastedBoard({ type: 'open', draft: content, source });
      dispatchPasteChoice({ type: 'clear' });
    },
    [],
  );

  const closePastedBoardSheet = useCallback(
    (retained?: UnsentPastedBoard) => {
      dispatchPastedBoard({ type: 'close', sheet: pastedBoardSheet, retained });
    },
    [pastedBoardSheet],
  );

  const handleComposerPaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>, disabled: boolean) => {
      if (disabled) {
        return;
      }

      const text = event.clipboardData.getData('text');
      if (!shouldPromptForPastedBoard(text)) return;

      event.preventDefault();
      dispatchPasteChoice({
        type: 'prompt',
        text,
        selection: {
          start: event.currentTarget.selectionStart,
          end: event.currentTarget.selectionEnd,
        },
      });
    },
    [],
  );

  const handleUsePasteAsBoard = useCallback(() => {
    if (pasteChoice.text) openPastedBoardSheet(pasteChoice.text, 'paste');
  }, [openPastedBoardSheet, pasteChoice.text]);

  const handleKeepPasteAsMessage = useCallback(() => {
    if (!pasteChoice.text) return;
    setInput((previous) => {
      if (
        pasteChoice.selection &&
        pasteChoice.selection.start >= 0 &&
        pasteChoice.selection.end >= pasteChoice.selection.start &&
        pasteChoice.selection.end <= previous.length
      ) {
        const beforeSelection = previous.slice(0, pasteChoice.selection.start);
        const afterSelection = previous.slice(pasteChoice.selection.end);
        return `${beforeSelection}${pasteChoice.text}${afterSelection}`;
      }

      const separator = previous && !previous.endsWith('\n') ? '\n' : '';
      return `${previous}${separator}${pasteChoice.text}`;
    });
    dispatchPasteChoice({ type: 'clear' });
  }, [pasteChoice.selection, pasteChoice.text, setInput]);

  return {
    pastedBoardSheet,
    dispatchPastedBoard,
    pasteChoice,
    dispatchPasteChoice,
    handleComposerPaste,
    openPastedBoardSheet,
    closePastedBoardSheet,
    handleUsePasteAsBoard,
    handleKeepPasteAsMessage,
  };
}

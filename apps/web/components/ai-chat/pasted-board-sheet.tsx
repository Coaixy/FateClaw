'use client';

import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ClipboardPaste } from 'lucide-react';

import { BottomSheet } from '@/components/ui/bottom-sheet';
import { chartLabel } from './chart-catalog';
import {
  Button,
  Input,
  TextArea,
  SheetActions,
  OptionPicker,
} from '@fateclaw/chat-ui/ui';
import type {
  UserPastedBoardInput,
  UnsentPastedBoard,
} from '@/features/chat/pasted-board-input';
import type { PaipanCatalogItem } from '@/features/paipan/api';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/use-toast';

interface PastedBoardSheetProps {
  open: boolean;
  initialContent: string;
  initialQuestion?: string;
  retained?: UnsentPastedBoard;
  catalog: PaipanCatalogItem[];
  submitBlockedMessage?: string;
  onClose: (retained?: UnsentPastedBoard) => void;
  onSubmit: (
    input: UserPastedBoardInput,
    onRejected: (reason: string) => void,
  ) => Promise<boolean>;
  modelControl?: ReactNode;
}

/**
 * 渲染自贴盘面输入弹层。
 *
 * @param props.open 是否打开弹层。
 * @param props.initialContent 初始盘面原文，通常来自输入框或粘贴内容。
 * @param props.catalog 可选术数目录，用于提供类型候选。
 * @param props.submitBlockedMessage 提交被业务权限拦截时展示的提示；为空时按表单校验和提交流程继续。
 * @param props.onClose 关闭弹层回调；提交中会被阻止，避免丢失正在发送的盘面。
 * @param props.onSubmit 通过基础校验后的提交回调。
 */
/** 自贴盘面表单草稿：类型与原文是同一份表单输入，打开弹层时一并重置。 */
interface DraftState {
  category: string;
  content: string;
}

/** 草稿动作；'reset' 在弹层打开时一次性写入完整草稿快照，避免 effect 内多次 setState。 */
type DraftAction =
  | { type: 'reset'; category: string; content: string }
  | { type: 'set-category'; value: string }
  | { type: 'set-content'; value: string };

function draftReducer(state: DraftState, action: DraftAction): DraftState {
  switch (action.type) {
    case 'reset':
      return { category: action.category, content: action.content };
    case 'set-category':
      return { ...state, category: action.value };
    case 'set-content':
      return { ...state, content: action.value };
  }
}

export function PastedBoardSheet({
  open,
  initialContent,
  initialQuestion,
  retained,
  catalog,
  submitBlockedMessage = '',
  modelControl,
  onClose,
  onSubmit,
}: PastedBoardSheetProps) {
  const { t } = useI18n();
  const { toast } = useToast();
  const categoryOptions = useMemo(() => {
    return catalog.map((item) => item.name);
  }, [catalog]);

  // category/content 是同一份表单草稿（打开弹层时一并重置），合并到 reducer；
  // submitting 是独立的异步提交生命周期，保持单独 state。
  const [draft, dispatchDraft] = useReducer(draftReducer, {
    category: retained?.category ?? categoryOptions[0] ?? '',
    content: retained?.content ?? initialContent,
  });
  const { category, content } = draft;
  const [question, setQuestion] = useState(
    retained?.question ?? initialQuestion ?? '',
  );
  const [custom, setCustom] = useState(
    retained ? !categoryOptions.includes(retained.category) : !catalog.length,
  );
  const [notSent, setNotSent] = useState(Boolean(retained));
  const [reason, setReason] = useState(retained?.reason);
  const [submitting, setSubmitting] = useState(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      setSubmitting(false);
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    dispatchDraft({
      type: 'reset',
      category: retained?.category ?? categoryOptions[0] ?? '',
      content: retained?.content ?? initialContent,
    });
  }, [categoryOptions, initialContent, open, retained]);

  const trimmedCategory = category.trim();
  const trimmedContent = content.trim();
  const busy = submitting;

  const handleSubmit = async () => {
    if (busy) return;
    if (submitBlockedMessage) {
      setNotSent(true);
      setReason(submitBlockedMessage);
      return;
    }
    if (!trimmedCategory) {
      toast('error', t('aiChat.pastedBoard.missingCategory'));
      return;
    }
    if (!trimmedContent) {
      toast('error', t('aiChat.pastedBoard.missingContent'));
      return;
    }
    setSubmitting(true);
    setNotSent(false);
    setReason(
      navigator.onLine === false ? t('aiChat.boardOffline') : undefined,
    );
    try {
      const accepted = await onSubmit(
        {
          category: trimmedCategory,
          content: trimmedContent,
          question: question.trim() || t('aiChat.pastedBoard.defaultQuestion'),
        },
        setReason,
      );
      if (accepted) onClose();
      else setNotSent(true);
    } catch {
      setNotSent(true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    if (busy) return;
    onClose(notSent ? { category, content, question, reason } : undefined);
  };

  const footer = (
    <SheetActions>
      {notSent && (
        <p className="w-full text-sm text-error" role="alert">
          {t('aiChat.boardSendFailed')}{' '}
          {reason === '费用来源已变化，请核对后再发送'
            ? t('aiChat.boardPoolChanged')
            : reason}
        </p>
      )}
      {modelControl ? <div className="w-full">{modelControl}</div> : null}
      <Button
        type="button"
        variant="secondary"
        disabled={busy}
        onClick={handleClose}
      >
        {t('common.cancel')}
      </Button>
      <Button
        type="button"
        loading={busy}
        disabled={busy || !trimmedContent || !trimmedCategory}
        icon={<ClipboardPaste size={14} />}
        onClick={() => void handleSubmit()}
      >
        {t('letfate.pasteSend')}
      </Button>
    </SheetActions>
  );

  return (
    <BottomSheet
      open={open}
      onClose={handleClose}
      closeOnOverlay={!busy}
      busy={busy}
      closeLabel={t('letfate.close')}
      size="md"
      title={t('aiChat.pastedBoard.title')}
      footer={footer}
    >
      <fieldset className="lf-steps" disabled={busy}>
        <OptionPicker
          title={t('aiChat.pastedBoard.categoryLabel')}
          value={custom ? 'other' : category}
          options={[
            ...catalog.map((item) => ({
              value: item.name,
              label: chartLabel(item, t),
            })),
            { value: 'other', label: t('letfate.customCategory') },
          ]}
          onChange={(value) => {
            if (!value) return;
            setCustom(value === 'other');
            dispatchDraft({
              type: 'set-category',
              value: value === 'other' ? '' : value,
            });
          }}
        />
        {custom && (
          <Input
            aria-label={t('letfate.customCategory')}
            placeholder={t('aiChat.pastedBoard.categoryPlaceholder')}
            value={category}
            onChange={(event) =>
              dispatchDraft({
                type: 'set-category',
                value: event.currentTarget.value,
              })
            }
          />
        )}
        <div>
          <label htmlFor="pasted-board-content" className="ui-label">
            {t('aiChat.pastedBoard.contentLabel')}
          </label>
          <TextArea
            id="pasted-board-content"
            value={content}
            onChange={(event) =>
              dispatchDraft({
                type: 'set-content',
                value: event.currentTarget.value,
              })
            }
            disabled={busy}
            rows={6}
            className="max-h-[35dvh] resize-y"
          />
        </div>
        <label>
          <span className="ui-label">{t('letfate.question')}</span>
          <TextArea
            rows={2}
            placeholder={t('aiChat.pastedBoard.defaultQuestion')}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
          />
        </label>
      </fieldset>
    </BottomSheet>
  );
}

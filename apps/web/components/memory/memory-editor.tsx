'use client';

import type { MemoryItemDto, MemoryKind } from '@fateclaw/contracts/memory';
import { SheetActions, TextArea } from '@fateclaw/chat-ui/ui';

import { BottomSheet } from '@fateclaw/chat-ui/ui';
import { Button } from '@fateclaw/chat-ui/components/ui/button';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';

export const MEMORY_CONTROL =
  'min-h-10 w-full rounded-lg border border-hairline bg-canvas px-3 text-[13px] text-ink outline-none focus:border-primary/50 disabled:opacity-50';

export interface MemoryEditorDraft {
  item: MemoryItemDto | null;
  content: string;
  kind: MemoryKind;
  subjectId: string;
}

export function MemoryEditor({
  draft,
  latest,
  saving,
  error,
  onChange,
  onClose,
  onSave,
}: {
  draft: MemoryEditorDraft | null;
  latest: MemoryItemDto | undefined;
  saving: boolean;
  error: string;
  onChange: (draft: MemoryEditorDraft) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const { t } = useI18n();
  const title = t(draft?.item ? 'memory.editTitle' : 'memory.createTitle');
  return (
    <BottomSheet
      open={Boolean(draft)}
      onClose={onClose}
      busy={saving}
      closeLabel={t('letfate.close')}
      closeOnOverlay={!saving}
      title={title}
      aria-label={title}
      footer={
        <SheetActions>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            {t('memory.cancel')}
          </Button>
          <Button
            loading={saving}
            disabled={!draft?.content.trim()}
            onClick={onSave}
          >
            {t('memory.save')}
          </Button>
        </SheetActions>
      }
    >
      {draft && (
        <form
          className="ui-form"
          onSubmit={(event) => {
            event.preventDefault();
            onSave();
          }}
        >
          <TextArea
            aria-label={t('memory.content')}
            required
            rows={5}
            disabled={saving}
            value={draft.content}
            onChange={(event) =>
              onChange({ ...draft, content: event.currentTarget.value })
            }
          />
          {error && (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-error/20 bg-error/5 p-3 text-sm text-error"
            >
              <p>{error}</p>
              {latest &&
                draft.item &&
                latest.revision !== draft.item.revision && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      onChange({
                        item: latest,
                        content: latest.content,
                        kind: latest.kind,
                        subjectId: latest.subject_id,
                      })
                    }
                  >
                    {t('memory.loadLatest')}
                  </Button>
                )}
            </div>
          )}
        </form>
      )}
    </BottomSheet>
  );
}

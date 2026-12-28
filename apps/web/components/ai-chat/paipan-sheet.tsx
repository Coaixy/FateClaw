'use client';

import {
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { ChevronDown, Loader2, PencilLine } from 'lucide-react';
import {
  BottomSheet,
  Button,
  ChoiceGroup,
  FieldLabel,
  Input,
  OptionPicker,
  SheetActions,
} from '@fateclaw/chat-ui/ui';
import {
  INITIAL_PAIPAN_SHEET_STATE,
  paipanSheetReducer,
} from './paipan-sheet-state';
import {
  readPreferences,
  rememberPreference,
} from '@/features/paipan/preferences';
import { readTosses, tossCoins } from './paipan-flows/coin-toss';
import { ChartCatalog, chartLabel } from './chart-catalog';
import { CastTitle } from './cast-title';
import { ArtifactRenderer } from '@fateclaw/chat-ui/components/chat/artifact-renderer';
import {
  resolvePaipanFlow,
  type PaipanFlowChange,
  type PaipanFlowFieldKit,
} from '@/components/ai-chat/paipan-flows';
import {
  PAIPAN_FLOW_HELPERS,
  PAIPAN_SHEET_HELPERS,
} from '@/components/ai-chat/paipan-sheet-helpers';
import { type OriginalBoardDto } from '@fateclaw/contracts/chat';
import { BoardRevision } from './board-revision';
import { revisionDraft } from './paipan-sheet-helpers';
import type { GuestPreview } from '@/features/chat/login-handoff';
import {
  type PaipanCatalogItem,
  type PaipanCommitResponse,
  type PaipanSchema,
  paipanApi,
} from '@/features/paipan/api';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { ApiError } from '@/lib/http/client';
import { useToast } from '@fateclaw/chat-ui/lib/use-toast';

type PaipanSheetMode = 'pre-chat' | 'current-session';

interface PaipanSheetProps {
  open: boolean;
  mode: PaipanSheetMode;
  catalog: PaipanCatalogItem[];
  catalogLoading: boolean;
  preferenceOwner?: string;
  sessionId?: string;
  temporary?: boolean;
  collect?: {
    initial?: Record<string, unknown>;
    onInput: (input: Record<string, unknown>) => void;
  };
  initialSkill?: string | null;
  recovered?: GuestPreview;
  revision?: OriginalBoardDto;
  lockSkill?: boolean;
  canCommit?: boolean;
  onClose: () => void;
  chooseFirst?: boolean;
  onPaste?: () => void;
  onBoards?: () => void;
  onTurnOptions?: () => void;
  onReload?: () => void;
  onAuthRequired?: (preview?: GuestPreview) => void;
  onCommitted: (result: PaipanCommitResponse) => Promise<void> | void;
}

const {
  buildDateTimePickerValue,
  buildSubmitInputForSkill,
  formatArrayInputValue,
  getFieldCopy,
  getOptionLabel,
  getPrimaryType,
  getSimpleHiddenFieldPaths,
  getValueAtPath,
  hasVisibleSchemaFields,
  isValidInteger,
  pad2,
  parseDateTimePickerValue,
  parseDelimitedArrayInput,
  validateDraftForSkill,
} = PAIPAN_SHEET_HELPERS;

const PAIPAN_FLOW_FIELD_KIT: PaipanFlowFieldKit = {
  DateField,
  TimeField,
  DateTimeField,
  ChoiceGrid: ChoiceGroup,
  SelectField: OptionPicker,
  FieldTextInput,
};

function PropertyDescription({ text }: { text?: string }) {
  if (!text) return null;
  return <p className="ui-hint">{text}</p>;
}

function FormField({ children }: { children: ReactNode }) {
  return <div className="min-w-0">{children}</div>;
}

function FieldTextInput({
  title,
  required,
  description,
  value,
  placeholder,
  onChange,
}: {
  title: string;
  required?: boolean;
  description?: string;
  value: string;
  placeholder?: string;
  onChange: (value: string | undefined) => void;
}) {
  return (
    <FormField>
      <FieldLabel title={title} required={required} />
      <Input
        aria-label={title}
        type="text"
        value={value}
        onChange={(event) =>
          onChange(event.currentTarget.value.trim() || undefined)
        }
        placeholder={placeholder}
      />
      <PropertyDescription text={description} />
    </FormField>
  );
}

type PaipanDateTimeFieldMode = 'date' | 'time' | 'datetime';

type PaipanDateTimeFieldValue = {
  date?: string;
  hour?: unknown;
  minute?: unknown;
};

function PaipanDateTimeField({
  title,
  description,
  required,
  value,
  mode,
  onChange,
}: {
  title: string;
  description?: string;
  required?: boolean;
  value: PaipanDateTimeFieldValue;
  mode: PaipanDateTimeFieldMode;
  onChange: (value: { date?: string; hour?: number; minute?: number }) => void;
}) {
  const time = isValidInteger(value.hour)
    ? `${pad2(value.hour)}:${pad2(isValidInteger(value.minute) ? value.minute : 0)}`
    : '';
  const date = value.date ?? '';
  const inputValue =
    mode === 'date'
      ? date
      : mode === 'time'
        ? time
        : date && time
          ? `${date}T${time}`
          : '';

  return (
    <FormField>
      <FieldLabel title={title} required={required} />
      <Input
        type={mode === 'datetime' ? 'datetime-local' : mode}
        aria-label={title}
        required={required}
        value={inputValue}
        min={
          mode === 'time'
            ? undefined
            : `1900-01-01${mode === 'datetime' ? 'T00:00' : ''}`
        }
        max={
          mode === 'time'
            ? undefined
            : `2100-12-31${mode === 'datetime' ? 'T23:59' : ''}`
        }
        step={mode === 'date' ? undefined : 60}
        onChange={(event) => {
          const raw = event.currentTarget.value;
          if (mode === 'date') {
            onChange({ date: raw || undefined });
            return;
          }
          if (mode === 'datetime') {
            onChange(parseDateTimePickerValue(raw));
            return;
          }
          const [hour, minute] = raw.split(':');
          onChange({
            hour: raw ? Number(hour) : undefined,
            minute: raw ? Number(minute) : undefined,
          });
        }}
      />
      <PropertyDescription text={description} />
    </FormField>
  );
}

function DateField({
  title,
  description,
  required,
  value,
  onChange,
}: {
  title: string;
  description?: string;
  required?: boolean;
  value: string;
  onChange: (value: string | undefined) => void;
}) {
  return (
    <PaipanDateTimeField
      title={title}
      description={description}
      required={required}
      mode="date"
      value={{ date: value }}
      onChange={(next) => onChange(next.date)}
    />
  );
}

function TimeField({
  title,
  description,
  required,
  hour,
  minute,
  onChange,
}: {
  title: string;
  description?: string;
  required?: boolean;
  hour: unknown;
  minute: unknown;
  onChange: (next: { hour?: number; minute?: number }) => void;
}) {
  return (
    <PaipanDateTimeField
      title={title}
      description={description}
      required={required}
      mode="time"
      value={{ hour, minute }}
      onChange={(next) => onChange({ hour: next.hour, minute: next.minute })}
    />
  );
}

function DateTimeField({
  title,
  description,
  required,
  value,
  onChange,
}: {
  title: string;
  description?: string;
  required?: boolean;
  value: unknown;
  onChange: (value: string | undefined) => void;
}) {
  return (
    <PaipanDateTimeField
      title={title}
      description={description}
      required={required}
      mode="datetime"
      value={parseDateTimePickerValue(value)}
      onChange={(next) => onChange(buildDateTimePickerValue(next))}
    />
  );
}

function SchemaFields({
  schema,
  draft,
  pathPrefix = [],
  hiddenPaths,
  t,
  onChange,
}: {
  schema?: PaipanSchema;
  draft: Record<string, unknown>;
  pathPrefix?: string[];
  hiddenPaths: Set<string>;
  t: ReturnType<typeof useI18n>['t'];
  onChange: (path: string[], value: unknown) => void;
}) {
  if (!schema) return null;

  const visibleEntries = Object.entries(schema.properties).filter(
    ([key, property]) => {
      const path = [...pathPrefix, key];
      const fieldPathKey = path.join('.');

      if (hiddenPaths.has(fieldPathKey)) {
        return false;
      }

      const type = getPrimaryType(property);
      if (type === 'object' && property.properties) {
        return hasVisibleSchemaFields(
          {
            type: 'object',
            properties: property.properties,
            required: property.required,
          },
          hiddenPaths,
          path,
        );
      }

      return true;
    },
  );

  if (visibleEntries.length === 0) {
    return null;
  }

  return (
    <div className="space-y-4">
      {visibleEntries.map(([key, property]) => {
        const path = [...pathPrefix, key];
        const fieldPathKey = path.join('.');
        const value = getValueAtPath(draft, path);
        const type = getPrimaryType(property);
        const required = schema.required?.includes(key);
        const copy = getFieldCopy(fieldPathKey, key, property.description, t);

        if (type === 'object' && property.properties) {
          return (
            <div
              key={fieldPathKey}
              className="rounded-2xl border border-hairline bg-surface-card/50 p-4"
            >
              <FieldLabel title={copy.label} required={required} />
              <PropertyDescription text={copy.description} />
              <div className="mt-3">
                <SchemaFields
                  schema={{
                    type: 'object',
                    properties: property.properties,
                    required: property.required,
                  }}
                  draft={draft}
                  pathPrefix={path}
                  hiddenPaths={hiddenPaths}
                  t={t}
                  onChange={onChange}
                />
              </div>
            </div>
          );
        }

        if (type === 'boolean') {
          return (
            <label
              key={fieldPathKey}
              className="flex cursor-pointer items-start gap-3 rounded-2xl border border-hairline bg-surface-card/50 px-4 py-3"
            >
              <input
                type="checkbox"
                checked={Boolean(value)}
                onChange={(event) =>
                  onChange(path, event.currentTarget.checked)
                }
                className="mt-1 h-4 w-4 rounded border-hairline bg-transparent accent-primary"
              />
              <div className="min-w-0">
                <FieldLabel title={copy.label} required={required} />
                <PropertyDescription text={copy.description} />
              </div>
            </label>
          );
        }

        if (
          type === 'array' &&
          property.items?.enum &&
          property.items.enum.length > 0
        ) {
          const selectedValues = Array.isArray(value) ? value : [];
          return (
            <div
              key={fieldPathKey}
              className="rounded-2xl border border-hairline bg-surface-card/50 p-4"
            >
              <FieldLabel title={copy.label} required={required} />
              <PropertyDescription text={copy.description} />
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {property.items.enum.map((option) => {
                  const label = getOptionLabel(fieldPathKey, option, t);
                  const checked = selectedValues.includes(option);
                  return (
                    <label
                      key={`${fieldPathKey}-${String(option)}`}
                      className="flex cursor-pointer items-center gap-2 rounded-xl border border-hairline px-3 py-2 text-[12px] text-ink"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => {
                          const next = new Set(selectedValues);
                          if (event.currentTarget.checked) {
                            next.add(option);
                          } else {
                            next.delete(option);
                          }
                          onChange(path, Array.from(next));
                        }}
                        className="h-4 w-4 rounded border-hairline accent-primary"
                      />
                      <span>{label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          );
        }

        if (property.enum?.length) {
          return (
            <OptionPicker
              key={fieldPathKey}
              title={copy.label}
              required={required}
              description={copy.description}
              value={String(value ?? '')}
              placeholder={t('aiChat.paipanSheet.selectPlaceholder')}
              options={property.enum.map((option) => ({
                value: String(option),
                label: getOptionLabel(fieldPathKey, option, t),
              }))}
              onChange={(next) => onChange(path, next)}
            />
          );
        }

        if (type === 'array') {
          return (
            <div key={fieldPathKey}>
              <FieldLabel title={copy.label} required={required} />
              <Input
                aria-label={copy.label}
                type="text"
                value={formatArrayInputValue(value)}
                onChange={(event) =>
                  onChange(
                    path,
                    parseDelimitedArrayInput(
                      event.currentTarget.value,
                      property.items?.type ?? 'string',
                    ),
                  )
                }
                placeholder={
                  copy.placeholder ?? t('aiChat.paipanSheet.arrayPlaceholder')
                }
              />
              <PropertyDescription text={copy.description} />
            </div>
          );
        }

        if (type === 'integer' || type === 'number') {
          return (
            <div key={fieldPathKey}>
              <FieldLabel title={copy.label} required={required} />
              <Input
                aria-label={copy.label}
                type="number"
                inputMode="numeric"
                min={property.minimum}
                max={property.maximum}
                value={typeof value === 'number' ? String(value) : ''}
                onChange={(event) => {
                  const raw = event.currentTarget.value.trim();
                  if (!raw) {
                    onChange(path, undefined);
                    return;
                  }
                  onChange(
                    path,
                    type === 'integer' ? Number.parseInt(raw, 10) : Number(raw),
                  );
                }}
                placeholder={copy.placeholder}
              />
              <PropertyDescription text={copy.description} />
            </div>
          );
        }

        return (
          <div key={fieldPathKey}>
            <FieldLabel title={copy.label} required={required} />
            <Input
              aria-label={copy.label}
              type="text"
              value={typeof value === 'string' ? value : ''}
              onChange={(event) =>
                onChange(path, event.currentTarget.value.trim() || undefined)
              }
              placeholder={copy.placeholder}
            />
            <PropertyDescription text={copy.description} />
          </div>
        );
      })}
    </div>
  );
}

export function PaipanSheet({
  open,
  mode,
  catalog,
  catalogLoading,
  sessionId,
  temporary,
  preferenceOwner,
  collect,
  initialSkill,
  recovered,
  revision,
  lockSkill = false,
  canCommit = true,
  onClose,
  chooseFirst = false,
  onPaste,
  onBoards,
  onTurnOptions,
  onReload,
  onAuthRequired,
  onCommitted,
}: PaipanSheetProps) {
  const { toast } = useToast();
  const { t } = useI18n();
  const [sheet, dispatchSheet] = useReducer(
    paipanSheetReducer,
    recovered
      ? {
          ...INITIAL_PAIPAN_SHEET_STATE,
          selectedSkill: recovered.previewResult.skillContextEntry.skill,
          draft: recovered.draft,
          previewResult: recovered.previewResult,
        }
      : revision
        ? {
            ...INITIAL_PAIPAN_SHEET_STATE,
            selectedSkill: revision.entry.skill,
            draft: revisionDraft(
              revision.entry,
              catalog.find((item) => item.skill === revision.entry.skill)
                ?.parameters,
            ),
          }
        : INITIAL_PAIPAN_SHEET_STATE,
  );
  const boardView = useRef<HTMLDivElement>(null);
  const previewRateId = useId();
  const preview = sheet.previewResult;
  const [expiredId, setExpiredId] = useState<string>();
  const expired = preview && preview.previewId === expiredId;

  useEffect(() => {
    if (!preview || canCommit) return;
    const timeout = window.setTimeout(
      () => setExpiredId(preview.previewId),
      Math.max(0, Date.parse(preview.expiresAt) - Date.now()),
    );
    return () => window.clearTimeout(timeout);
  }, [preview, canCommit]);

  const selectedCatalogItem = useMemo(
    () => catalog.find((item) => item.skill === sheet.selectedSkill) ?? null,
    [catalog, sheet.selectedSkill],
  );
  const selectedFlow = selectedCatalogItem
    ? resolvePaipanFlow(selectedCatalogItem.skill)
    : null;
  const SelectedFlow = selectedFlow;

  const hiddenPaths = useMemo(
    () =>
      new Set(
        selectedCatalogItem
          ? getSimpleHiddenFieldPaths(selectedCatalogItem.skill)
          : [],
      ),
    [selectedCatalogItem],
  );

  const hasAdvancedFields = useMemo(
    () => hasVisibleSchemaFields(selectedCatalogItem?.parameters, hiddenPaths),
    [hiddenPaths, selectedCatalogItem],
  );

  const [autopick, setAutopick] = useState(!recovered && !revision);
  useEffect(() => {
    if (!open) {
      dispatchSheet({ type: 'reset' });
      setAutopick(true);
      return;
    }
    if (!catalog.length || !autopick) return;
    if (initialSkill || !chooseFirst) {
      const item = initialSkill
        ? catalog.find((entry) => entry.skill === initialSkill)
        : catalog[0];
      dispatchSheet({
        type: 'pick',
        item,
        preferences:
          item && (collect?.initial ?? readPreferences(preferenceOwner, item)),
      });
    }
    setAutopick(false);
  }, [
    open,
    catalog,
    initialSkill,
    chooseFirst,
    autopick,
    preferenceOwner,
    collect,
  ]);

  const handleManyChanges = (changes: PaipanFlowChange[]) => {
    dispatchSheet({ type: 'changeDraft', changes });
    if (!preferenceOwner || !selectedCatalogItem) return;
    for (const { path, value } of changes) {
      if (path.length === 1)
        rememberPreference(
          preferenceOwner,
          selectedCatalogItem,
          path[0],
          value,
        );
    }
  };

  const handleChange = (path: string[], value: unknown) => {
    handleManyChanges([{ path, value }]);
  };

  const buildCurrentSubmitInput = (): Record<string, unknown> | null => {
    if (!selectedCatalogItem) {
      return null;
    }

    const validationError = validateDraftForSkill(
      selectedCatalogItem.skill,
      sheet.draft,
      t,
    );
    if (validationError) {
      toast('error', validationError);
      return null;
    }

    return buildSubmitInputForSkill(selectedCatalogItem.skill, sheet.draft);
  };

  const handlePreview = async () => {
    if (!selectedCatalogItem) {
      toast('error', t('aiChat.paipanSheet.toast.missingSkill'));
      return;
    }

    const submitInput = buildCurrentSubmitInput();
    if (!submitInput) {
      return;
    }

    if (collect) {
      if (JSON.stringify(submitInput).length > 500) {
        toast('error', '参数过长，请减少可选参数。');
        return;
      }
      collect.onInput(submitInput);
      return;
    }
    dispatchSheet({ type: 'setSubmitting', value: true });
    try {
      const result = await paipanApi.preview({
        skill: selectedCatalogItem.skill,
        input: submitInput,
        ...(revision
          ? {
              revisionOf: {
                sessionId,
                versionId: revision.summary.version_id,
              },
            }
          : {}),
      });
      dispatchSheet({
        type: 'previewSuccess',
        result,
      });
    } catch (error) {
      dispatchSheet({
        type: 'previewFailed',
        message:
          error instanceof ApiError && error.status === 0
            ? t('letfate.previewOffline')
            : error instanceof Error
              ? error.message
              : t('aiChat.paipanSheet.toast.previewFailed'),
      });
    } finally {
      dispatchSheet({ type: 'setSubmitting', value: false });
    }
  };

  const locateLine = (position: number) => {
    const row = boardView.current?.querySelector<HTMLDetailsElement>(
      `details[data-yao="${position}"]`,
    );
    if (!row) {
      toast('info', t('common.loading'));
      return;
    }
    row.open = true;
    const summary = row.querySelector('summary');
    summary?.focus({ preventScroll: true });
    summary?.scrollIntoView({ block: 'start' });
  };

  const requestLogin = () => {
    if (preview && !(Date.parse(preview.expiresAt) > Date.now())) {
      setExpiredId(preview.previewId);
      return;
    }
    const openLine = boardView.current?.querySelector<HTMLDetailsElement>(
      'details[data-yao][open]',
    )?.dataset.yao;
    onAuthRequired?.(
      sheet.previewResult
        ? {
            previewResult: sheet.previewResult,
            draft: sheet.draft,
            openLine: openLine ? Number(openLine) : undefined,
          }
        : undefined,
    );
  };

  const [savingToLibrary, setSavingToLibrary] = useState(false);
  const saveToLibrary = async () => {
    if (!canCommit || !preview || sheet.submitting) return;
    setSavingToLibrary(true);
    dispatchSheet({ type: 'setSubmitting', value: true });
    try {
      await paipanApi.save(preview.previewId);
      toast('success', t('letfate.savedToLibrary'));
      onClose();
    } catch (error) {
      toast(
        'error',
        error instanceof Error
          ? error.message
          : t('aiChat.paipanSheet.toast.insertFailed'),
      );
    } finally {
      setSavingToLibrary(false);
      dispatchSheet({ type: 'setSubmitting', value: false });
    }
  };

  const handleCommitIntoCurrentSession = async () => {
    if (!canCommit) {
      requestLogin();
      return;
    }

    if (!selectedCatalogItem || !sessionId) {
      toast('error', t('aiChat.paipanSheet.toast.missingSession'));
      return;
    }

    if (!sheet.previewResult) return;
    dispatchSheet({ type: 'setSubmitting', value: true });
    try {
      const result = await paipanApi.commit({
        target: 'current_session',
        sessionId,
        previewId: sheet.previewResult.previewId,
      });
      await onCommitted(result);
      onClose();
    } catch (error) {
      toast(
        'error',
        error instanceof Error
          ? error.message
          : t('aiChat.paipanSheet.toast.insertFailed'),
      );
    } finally {
      dispatchSheet({ type: 'setSubmitting', value: false });
    }
  };

  const handleStartChatFromPreview = async () => {
    if (!canCommit) {
      requestLogin();
      return;
    }

    if (!sheet.previewResult) {
      toast('error', t('aiChat.paipanSheet.toast.missingPreview'));
      return;
    }
    dispatchSheet({ type: 'setSubmitting', value: true });
    try {
      const result = await paipanApi.commit({
        target: 'new_session_from_preview',
        previewId: sheet.previewResult.previewId,
      });
      await onCommitted(result);
      onClose();
    } catch (error) {
      toast(
        'error',
        error instanceof Error
          ? error.message
          : t('aiChat.paipanSheet.toast.createSessionFailed'),
      );
    } finally {
      dispatchSheet({ type: 'setSubmitting', value: false });
    }
  };

  const advancedContent =
    selectedCatalogItem && hasAdvancedFields ? (
      <div>
        <button
          type="button"
          onClick={() => dispatchSheet({ type: 'toggleAdvanced' })}
          aria-expanded={sheet.advancedOpen}
          className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-ink"
        >
          {t('aiChat.paipanSheet.advancedTitle')}
          <ChevronDown
            size={13}
            className={`shrink-0 text-muted transition-transform duration-200 ${
              sheet.advancedOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {sheet.advancedOpen && (
          <div className="mt-2 border-t border-hairline pt-3">
            <SchemaFields
              schema={selectedCatalogItem.parameters}
              draft={sheet.draft}
              hiddenPaths={hiddenPaths}
              t={t}
              onChange={handleChange}
            />
          </div>
        )}
      </div>
    ) : null;

  const skill = selectedCatalogItem?.skill;
  const selected = selectedCatalogItem
    ? chartLabel(selectedCatalogItem, t)
    : '';
  const canGoBack = !!selectedCatalogItem && !lockSkill;
  const step = preview ? 'preview' : (skill ?? 'catalog');
  const action =
    skill === 'iching-paipan' || skill === 'jingzhan-paipan'
      ? 'cast'
      : skill === 'qimen-paipan'
        ? 'castQi'
        : 'preview';
  const invalid = selectedCatalogItem
    ? validateDraftForSkill(selectedCatalogItem.skill, sheet.draft, t)
    : null;
  const tosses =
    sheet.draft.method === 'coins' ? readTosses(sheet.draft) : null;
  const footer = selectedCatalogItem ? (
    <SheetActions>
      {preview ? (
        <>
          <Button
            variant="secondary"
            type="button"
            disabled={sheet.submitting}
            icon={<PencilLine size={16} />}
            onClick={() => dispatchSheet({ type: 'editInput' })}
          >
            {t('aiChat.paipanSheet.actions.editInput')}
          </Button>
          {canCommit && !expired && !temporary && (
            <Button
              type="button"
              variant="secondary"
              disabled={sheet.submitting}
              loading={savingToLibrary}
              onClick={() => void saveToLibrary()}
            >
              {t('letfate.onlySave')}
            </Button>
          )}
          {!expired && (
            <Button
              type="button"
              disabled={savingToLibrary}
              loading={sheet.submitting && !savingToLibrary}
              aria-describedby={!canCommit ? previewRateId : undefined}
              onClick={() =>
                void (mode === 'pre-chat'
                  ? handleStartChatFromPreview()
                  : handleCommitIntoCurrentSession())
              }
            >
              {canCommit
                ? t('letfate.keep')
                : t('aiChat.paipanSheet.actions.loginStartChat')}
            </Button>
          )}
        </>
      ) : tosses && tosses.length < 6 ? (
        <Button
          type="button"
          className="lf-toss-action"
          onClick={() => handleChange(['$tosses'], [...tosses, tossCoins()])}
        >
          {t('aiChat.paipanFlows.iching.rollOne')}
        </Button>
      ) : (
        <Button
          type="button"
          className={tosses ? 'lf-toss-action' : undefined}
          disabled={!!invalid}
          title={invalid ?? undefined}
          loading={sheet.submitting}
          onClick={() => void handlePreview()}
        >
          {collect
            ? '带入问题卡'
            : !canCommit && action === 'cast'
              ? t('letfate.freeCast')
              : t('letfate.' + action)}
        </Button>
      )}
    </SheetActions>
  ) : undefined;
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      busy={sheet.submitting}
      variant={preview ? 'fullscreen-sheet' : 'sheet'}
      fillHeight={Boolean(preview)}
      size={preview ? 'lg' : 'md'}
      title={
        preview?.skillContextEntry.skill === 'iching-paipan' ? (
          <CastTitle preview={preview} onLocate={locateLine} />
        ) : selectedCatalogItem ? (
          selected
        ) : (
          t('letfate.tools')
        )
      }
      stepKey={step}
      stepDepth={preview ? 2 : selectedCatalogItem ? 1 : 0}
      closeLabel={t('letfate.close')}
      backLabel={t('letfate.back')}
      onBack={
        canGoBack && !preview
          ? () => dispatchSheet({ type: 'pick' })
          : undefined
      }
      footer={
        footer && (
          <>
            {sheet.previewError && (
              <p className="lf-preview-error" role="alert">
                {sheet.previewError}
              </p>
            )}
            {preview && !canCommit && (
              <p className="lf-preview-rate" role="status" id={previewRateId}>
                {t(expired ? 'letfate.previewExpired' : 'letfate.previewRate')}
              </p>
            )}
            {footer}
          </>
        )
      }
    >
      <div key={step} className="lf-sheet-step">
        {revision && !preview && (
          <p className="mb-3 rounded-xl bg-surface-soft p-3 text-sm leading-relaxed">
            修改后将另存一版，原盘和已有解读保留。
            {!revision.entry.chartInput
              ? '旧盘未记录输入参数，请重新填写。'
              : ['dayan', 'lueshifa'].includes(
                    String(revision.entry.chartInput.method),
                  )
                ? '已沿用原爻码，如需重新起卦请更换方式。'
                : ''}
          </p>
        )}
        {preview ? (
          <div className="lf-board-view" ref={boardView}>
            <BoardRevision
              before={revision?.entry.chartInput}
              entry={preview.skillContextEntry}
            />
            <ArtifactRenderer
              fitViewportHeight
              initialOpenLine={
                preview === recovered?.previewResult
                  ? recovered.openLine
                  : undefined
              }
              entries={[preview.skillContextEntry]}
            />
          </div>
        ) : catalogLoading ? (
          <div role="status" className="lf-steps">
            <Loader2
              className="animate-spin"
              size={20}
              aria-label={t('common.loading')}
            />
          </div>
        ) : !selectedCatalogItem ? (
          <ChartCatalog
            catalog={catalog}
            onChoose={(item) =>
              dispatchSheet({
                type: 'pick',
                item,
                preferences: readPreferences(preferenceOwner, item),
              })
            }
            onPaste={onPaste}
            onBoards={onBoards}
            onTurnOptions={onTurnOptions}
            onReload={onReload}
          />
        ) : (
          <fieldset disabled={sheet.submitting} className="lf-steps">
            {SelectedFlow ? (
              <SelectedFlow
                draft={sheet.draft}
                fieldKit={PAIPAN_FLOW_FIELD_KIT}
                helpers={PAIPAN_FLOW_HELPERS}
                onChange={handleChange}
                onManyChanges={handleManyChanges}
                finalContent={advancedContent}
              />
            ) : (
              advancedContent
            )}
          </fieldset>
        )}
      </div>
    </BottomSheet>
  );
}

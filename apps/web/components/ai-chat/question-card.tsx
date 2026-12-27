'use client';

import { ChartAnswer } from './chart-answer';
import type { PaipanCatalogItem } from '@/features/paipan/api';
import {
  chartField,
  formatChartAnswer,
  validQuestionNumber,
  type QuestionResponse,
} from '@fateclaw/contracts/chat';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  PencilLine,
  X,
} from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { shouldSendOnEnter } from './ai-chat-composer';
import { useChatDraft } from '@/features/chat/hooks/use-chat-draft';
import {
  Scenery,
  paintings,
} from '@fateclaw/chat-ui/components/reading/scenery';
import {
  answerText,
  composeAnswer,
  visibleSteps,
  responseFields,
  type Step,
  type Answer,
} from '@/features/chat/interactive-questions';

interface CardDraft {
  index: number;
  answers: Answer[];
  expires: number;
}
function readDraft(raw: string, steps: Step[]): CardDraft {
  if (raw) {
    try {
      const saved: CardDraft = JSON.parse(raw);
      if (
        Number.isInteger(saved.index) &&
        steps[saved.index] &&
        Number.isFinite(saved.expires) &&
        saved.expires > Date.now() &&
        Array.isArray(saved.answers) &&
        saved.answers.length === steps.length &&
        steps.every((step, i) => {
          const a = saved.answers[i];
          return (
            typeof a.text === 'string' &&
            a.text.length <= 500 &&
            Array.isArray(a.choices) &&
            (step.multiple || a.choices.length <= 1) &&
            a.choices.every((n) => Number.isInteger(n) && step.options[n]) &&
            (step.field !== 'numbers' ||
              (Array.isArray(a.numbers) &&
                a.numbers.length === 3 &&
                a.numbers.every((n) => typeof n === 'string' && n.length <= 9)))
          );
        })
      ) {
        const path = visibleSteps(steps, saved.answers);
        const current = path.indexOf(saved.index);
        if (
          current >= 0 &&
          path
            .slice(0, current)
            .every((i) => answerText(steps[i], saved.answers[i]))
        )
          return saved;
      }
    } catch {
      /* The original message remains available if a saved draft is unreadable. */
    }
  }
  return {
    index: 0,
    expires: Date.now() + 1800000,
    answers: steps.map((step) => ({
      choices: [],
      text: '',
      ...(step.field === 'numbers' ? { numbers: ['', '', ''] } : {}),
    })),
  };
}

export function QuestionCard({
  steps,
  catalog,
  animate = false,
  userId,
  draftId,
  onClose,
  onDirectReply,
  onAnswer,
  boundQuestion,
  disabled,
  hasDraft,
  followOnMount,
  loggedIn,
}: {
  catalog?: PaipanCatalogItem[];
  steps: Step[];
  animate?: boolean;
  userId?: string;
  draftId: string;
  onClose: () => void;
  onDirectReply?: () => void;
  onAnswer: (answer: string, fields?: QuestionResponse[]) => Promise<boolean>;
  boundQuestion?: boolean;
  disabled: boolean;
  hasDraft: boolean;
  followOnMount?: boolean;
  loggedIn: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const { input: raw, setInput: save } = useChatDraft({
    userId,
    sessionId: 'questions:' + draftId,
  });
  const draft = readDraft(raw, steps);
  const { index, answers } = draft;
  const step = steps[index],
    answer = answers[index];
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const custom = useRef<HTMLInputElement>(null);
  const going = useRef(false);
  const align = useRef(followOnMount);
  const path = visibleSteps(steps, answers);
  const position = path.indexOf(index);
  const previous = path[position - 1];
  const nextIndex = path[position + 1];
  const more = nextIndex !== undefined;
  const year = step.field === 'year';
  const dateType =
    step.field === 'date' || step.field === 'time'
      ? step.field
      : step.field === 'datetime'
        ? 'datetime-local'
        : undefined;
  const numeric = year || step.field === 'number' || step.field === 'yao';
  const numbers = step.field === 'numbers';
  const scrolls =
    !step.multiple &&
    step.options.length >= 2 &&
    step.options.length <= 3 &&
    step.options.every(
      (option) =>
        Array.from(option.label).length <= 12 &&
        Array.from(option.detail ?? '').length <= 16,
    );
  const customLabel = t(
    year
      ? 'questions.otherYear'
      : step.multiple
        ? 'questions.add'
        : step.options.length
          ? 'questions.other'
          : 'questions.write',
  );
  const ready = Boolean(answerText(step, answer));
  const blocked = disabled || busy || !ready || (hasDraft && !more);
  const invalidNumber =
    numbers &&
    answer.numbers?.some((n) => n && !validQuestionNumber(n.normalize('NFKC')));
  const warning =
    error ||
    (invalidNumber
      ? t('questions.invalidNumber')
      : year && answer.text && !ready
        ? t('questions.invalidYear')
        : step.field && answer.text && !ready
          ? '请检查该项的格式和取值。'
          : '');
  const showProgress = path.length > 1;

  useLayoutEffect(() => {
    // The list may finish loading after the viewport's initial layout.
    // On a restored turn scroll only if the reader was following the reply.
    if (!going.current && !align.current) return;
    if (going.current) heading.current?.focus({ preventScroll: true });
    going.current = false;
    align.current = false;
    const viewport = panel.current?.closest('[data-artifact-viewport]');
    if (viewport && panel.current) {
      const top =
        panel.current.getBoundingClientRect().top -
        viewport.getBoundingClientRect().top;
      if (top < 0 || top + panel.current.offsetHeight > viewport.clientHeight) {
        viewport.scrollTo({
          top: viewport.scrollTop + top - 6,
          behavior: 'instant',
        });
      }
    }
  }, [index]);

  function move(next: number, values = answers) {
    setError('');
    going.current = true;
    save(JSON.stringify({ ...draft, index: next, answers: values }));
  }
  function change(patch: Partial<Answer>) {
    setError('');
    const next = answers.slice();
    next[index] = { ...answer, ...patch };
    // Clear skipped data before persisting, including stale values when
    // backing out of a branch and later choosing it again.
    const reachable = visibleSteps(steps, next);
    for (let i = 0; i < next.length; i++) {
      if (!reachable.includes(i))
        next[i] = {
          choices: [],
          text: '',
          ...(steps[i].field === 'numbers' ? { numbers: ['', '', ''] } : {}),
        };
    }
    save(JSON.stringify({ ...draft, answers: next }));
  }
  function choose(n: number) {
    if (step.multiple) {
      change({
        choices: answer.choices.includes(n)
          ? answer.choices.filter((v) => v !== n)
          : [...answer.choices, n],
      });
    } else change({ choices: [n], text: '' });
  }
  function close() {
    if (lock.current) return;
    save('');
    onClose();
  }
  async function submit() {
    if (blocked || lock.current) return;
    if (more) {
      move(nextIndex);
      return;
    }
    const message = composeAnswer(steps, answers);
    if (!message) {
      setError(t(year ? 'questions.invalidDate' : 'questions.invalid'));
      return;
    }
    await send(message);
  }
  async function send(message: string) {
    if (lock.current || disabled || hasDraft) return;
    lock.current = true;
    setBusy(true);
    try {
      const accepted = boundQuestion
        ? await onAnswer(message, responseFields(steps, answers))
        : await onAnswer(message);
      if (accepted) save('');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className="lf-question"
      ref={panel}
      aria-labelledby={id}
      onKeyDown={(event) => {
        if (
          !event.currentTarget.contains(event.target as Node) ||
          event.nativeEvent.isComposing
        )
          return;
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
        } else if (
          event.target === custom.current &&
          shouldSendOnEnter(event)
        ) {
          event.preventDefault();
          void submit();
        } else if (
          (event.target === heading.current ||
            (event.target instanceof HTMLInputElement &&
              ['radio', 'checkbox'].includes(event.target.type))) &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          !busy &&
          !event.repeat
        ) {
          const choice = Number(event.key) - 1;
          if (step.options[choice]) {
            event.preventDefault();
            choose(choice);
          } else if (shouldSendOnEnter(event)) {
            event.preventDefault();
            void submit();
          }
        }
      }}
    >
      <header>
        <span>
          {t(step.multiple ? 'questions.multiple' : 'questions.confirm')}
        </span>
        {showProgress && (
          <span className="lf-question-position" aria-live="polite">
            {position + 1} / {path.length}
          </span>
        )}
        <button
          type="button"
          className="lf-question-close"
          aria-label={t('common.cancel')}
          disabled={busy}
          onClick={close}
        >
          <X size={17} />
        </button>
      </header>
      <h3 ref={heading} id={id} tabIndex={-1}>
        {step.title.replace(
          /\s*[（(](?:可?多选|可?多選|select all that apply)[）)](?=[?？]$)/i,
          '',
        )}
      </h3>
      {previous !== undefined && !numbers && (
        <p className="lf-question-prior">
          {t('questions.prior', {
            answer: chartField(steps[previous].field)
              ? formatChartAnswer(steps[previous].field, answers[previous].text)
              : answerText(steps[previous], answers[previous]),
          })}
        </p>
      )}
      {chartField(step.field) ? (
        <ChartAnswer
          key={index}
          skill={step.field}
          item={catalog?.find((item) => item.skill === step.field)}
          value={answer.text}
          disabled={busy}
          change={(text) => change({ choices: [], text })}
        />
      ) : step.field === 'gender' ? (
        <div
          className="flex flex-wrap gap-3"
          role="radiogroup"
          aria-labelledby={id}
        >
          {['男', '女'].map((value) => (
            <label
              key={value}
              className="flex min-h-11 items-center gap-2 rounded-xl border border-hairline px-4"
            >
              <input
                type="radio"
                name={id}
                disabled={busy}
                checked={answer.text === value}
                onChange={() => change({ text: value, choices: [] })}
              />
              {value}
            </label>
          ))}
        </div>
      ) : numbers ? (
        <>
          <p className="lf-question-note">{t('questions.numbersHint')}</p>
          <div className="lf-question-numbers">
            {answer.numbers?.map((number, n) => (
              <label key={n}>
                {t('letfate.digit', { n: n + 1 })}
                <input
                  disabled={busy}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={9}
                  value={number}
                  onKeyDown={(e) => {
                    if (shouldSendOnEnter(e)) {
                      e.preventDefault();
                      const inputs = panel.current?.querySelectorAll('input');
                      if (inputs?.[n + 1]) inputs[n + 1].focus();
                      else void submit();
                    }
                  }}
                  onPaste={(e) => {
                    const parts = e.clipboardData
                      .getData('text')
                      .normalize('NFKC')
                      .trim()
                      .split(/[\s,、]+/);
                    if (
                      parts.length === 3 &&
                      parts.every(validQuestionNumber)
                    ) {
                      e.preventDefault();
                      change({ numbers: parts });
                    }
                  }}
                  onChange={(event) =>
                    change({
                      numbers: answer.numbers?.map((v, i) =>
                        i === n ? event.target.value : v,
                      ),
                    })
                  }
                />
              </label>
            ))}
          </div>
        </>
      ) : (
        <>
          {step.options.length > 0 && (
            <div
              key={index}
              className="lf-question-options"
              data-art={scrolls ? 'scrolls' : 'strips'}
              data-reveal={animate || index > 0 || undefined}
              role={step.multiple ? 'group' : 'radiogroup'}
              aria-labelledby={id}
            >
              {step.options.map((choice, i) => (
                <label key={i} style={{ '--order': i } as React.CSSProperties}>
                  <input
                    type={step.multiple ? 'checkbox' : 'radio'}
                    name={id}
                    checked={answer.choices.includes(i)}
                    disabled={busy}
                    onChange={() => choose(i)}
                  />
                  <span className="lf-question-number" aria-hidden="true">
                    {answer.choices.includes(i) ? <Check size={15} /> : i + 1}
                  </span>
                  <span>
                    {choice.label}
                    {choice.detail && <small>{choice.detail}</small>}
                  </span>
                  <span className="lf-option-scene" aria-hidden="true">
                    <Scenery scene={paintings[i % paintings.length]} />
                  </span>
                </label>
              ))}
            </div>
          )}
          <label className="lf-question-custom">
            <PencilLine size={16} aria-hidden="true" />
            <input
              disabled={busy}
              type={dateType ?? 'text'}
              min={
                dateType === 'date'
                  ? '1900-01-01'
                  : dateType === 'datetime-local'
                    ? '1900-01-01T00:00'
                    : undefined
              }
              max={
                dateType === 'date'
                  ? '2100-12-31'
                  : dateType === 'datetime-local'
                    ? '2100-12-31T23:59'
                    : undefined
              }
              value={answer.text}
              ref={custom}
              autoComplete="off"
              inputMode={dateType ? undefined : numeric ? 'numeric' : 'text'}
              maxLength={
                year ? 4 : step.field === 'yao' ? 6 : numeric ? 9 : 500
              }
              placeholder={customLabel}
              aria-label={step.field && !year ? step.title : customLabel}
              onChange={(e) =>
                change({
                  text: e.target.value,
                  choices: step.multiple ? answer.choices : [],
                })
              }
            />
          </label>
        </>
      )}
      {warning && <p role="alert">{warning}</p>}
      {hasDraft && !more && (
        <p className="lf-question-note" role="status">
          {t('questions.draft')}
        </p>
      )}
      {!more && (
        <p className="lf-question-note">{t('letfate.questionPrice')}</p>
      )}
      <footer>
        {previous !== undefined ? (
          <button type="button" onClick={() => move(previous)} disabled={busy}>
            <ArrowLeft size={15} />
            {t('questions.previous')}
          </button>
        ) : (
          <button
            type="button"
            onClick={onDirectReply ?? close}
            disabled={busy}
          >
            {t('questions.type')}
          </button>
        )}
        <button
          type="button"
          className="lf-question-next"
          onClick={() => void submit()}
          disabled={blocked}
        >
          {t(
            more
              ? 'questions.next'
              : !loggedIn
                ? 'questions.login'
                : 'questions.submit',
          )}
          {more ? <ArrowRight size={16} /> : <ArrowUp size={16} />}
        </button>
      </footer>
    </section>
  );
}

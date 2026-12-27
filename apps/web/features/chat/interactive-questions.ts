import {
  questionPath,
  validQuestionField,
  resolveQuestionAnswers,
  type QuestionResponse,
  nativeChatQuestions,
  formatChatQuestions,
  type ChatQuestion,
} from '@fateclaw/contracts/chat';
import type { Message } from './api';
import { splitFinalTurnMarker } from './utils/markers';
export type Step = ChatQuestion;
export type Answer = { choices: number[]; text: string; numbers?: string[] };

// Only a stored question with a matching receipt can become a form. An
// ordinary reply, including a numbered list, is never a client-side action.
export function replySteps(message?: Message): Step[] | undefined {
  if (
    !message?.is_bot_message ||
    message.metadata?.kind !== 'final' ||
    !message.metadata.question_id ||
    (message.metadata.question_state &&
      message.metadata.question_state !== 'open') ||
    (message.metadata.question_expires_at &&
      !(Date.parse(message.metadata.question_expires_at) > Date.now()))
  )
    return;
  const steps = nativeChatQuestions(message.metadata.questions);
  if (
    steps &&
    formatChatQuestions(steps) ===
      splitFinalTurnMarker(message.content).body.trim()
  )
    return steps;
}

/** A typed, exact terminal choice should consume the same pending form as
 * a click. Never guess a choice from a fragment or send incomplete fields. */
export function typedQuestionChoice(
  message: Message | undefined,
  text: string,
) {
  const id = message?.metadata?.question_id;
  if (!id) return;
  const steps = replySteps(message);
  if (!steps?.length || steps[0].multiple) return;
  const index = steps[0].options.findIndex((option) => option.label === text);
  if (index < 0) return;
  const responses = [{ question: 1, options: [index + 1], text: '' }];
  if (resolveQuestionAnswers(steps, responses)?.content !== text) return;
  return { id, responses };
}

export function answerText(step: Step, answer?: Answer) {
  if (!answer) return '';
  if (step.field === 'numbers') {
    const numbers =
      answer.numbers?.map((n) => n.normalize('NFKC').trim()) ?? [];
    const value = numbers.join(' ');
    return numbers.length === 3 && validQuestionField('numbers', value)
      ? value
      : '';
  }
  const labels = answer.choices
    .map((i) => step.options[i]?.label)
    .filter(Boolean);
  const text = answer.text.trim();
  if (step.field && step.field !== 'year')
    return validQuestionField(step.field, text) ? text : '';
  if (step.field === 'year') {
    const value = (labels[0] || text).normalize('NFKC');
    return validQuestionField('year', value) ? value : '';
  }
  return [...labels, text].filter(Boolean).join('、');
}

function toResponse(
  step: Step,
  answer: Answer | undefined,
  index: number,
): QuestionResponse {
  return {
    question: index + 1,
    options: (answer?.choices ?? []).map((n) => n + 1),
    text:
      step.field && answer
        ? answerText(step, answer)
        : (answer?.text.trim() ?? ''),
  };
}

export function visibleSteps(steps: Step[], answers: Answer[]) {
  return questionPath(
    steps,
    steps.map((step, i) => toResponse(step, answers[i], i)),
  );
}
export function responseFields(steps: Step[], answers: Answer[]) {
  return visibleSteps(steps, answers).map((i) =>
    toResponse(steps[i], answers[i], i),
  );
}

export function nextStep(
  steps: Step[],
  index: number,
  answer: Answer,
  answers: Answer[] = [],
) {
  const values = answers.slice();
  values[index] = answer;
  return visibleSteps(steps, values).some((i) => i > index);
}

export function composeAnswer(steps: Step[], answers: Answer[]) {
  return resolveQuestionAnswers(steps, responseFields(steps, answers))?.content;
}

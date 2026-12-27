import type { AgentRequestData } from '@fateclaw/contracts/agent';
import type { EffectiveLlmRuntimeConfig } from '#modules/system/system-config';
import type { RequestWalletSnapshot } from '#modules/billing/wallet';
import type { NewMessage } from '#shared/types';

export interface AiChatSubmission extends AgentRequestData {
  memoryMode?: 'disabled';
  memoryActorId?: string;
  sessionId: string;
  userMessageId?: string;
  requestId?: string;
  submission?: { id: string; hash: string };
  questionId?: string;
  questionAnswers?: import('@fateclaw/contracts/chat').QuestionResponse[];
  llmRuntime?: EffectiveLlmRuntimeConfig;
  walletSnapshot?: RequestWalletSnapshot;
  waitForResponse?: boolean;
  messageToPersist?: NewMessage;
  recoveryExecutionId?: string;
  recoveryDeadlineAt?: string;
}

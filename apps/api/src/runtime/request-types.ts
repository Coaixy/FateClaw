import type { AgentRequestData } from '@fateclaw/contracts/agent';
import type { NewMessage } from '#shared/types';

export interface AiChatSubmission extends AgentRequestData {
  sessionId: string;
  userMessageId: string;
  messageToPersist: NewMessage;
  submission?: { id: string; hash: string };
  questionId?: string;
  questionAnswers?: import('@fateclaw/contracts/chat').QuestionResponse[];
}

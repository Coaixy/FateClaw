import type { HistoryMessage } from '@fateclaw/contracts/agent';
import { getUserSoulContent } from '#infrastructure/db';

export interface StructuredInput {
  userMessage: string;
  history: HistoryMessage[];
  userName: string;
  assistantName: string;
  personaPrompt?: string;
}

export async function buildStructuredInputForSession(
  identity: {
    runtimeId: string;
    userName: string;
    assistantName: string;
    soulUserId?: string;
  },
  userMessage: string,
  sessionId: string,
  model: string,
  contextWindowTokens?: number,
): Promise<StructuredInput> {
  void sessionId;
  void model;
  void contextWindowTokens;
  const personaPrompt = identity.soulUserId
    ? (await getUserSoulContent(identity.soulUserId)).trim() || undefined
    : undefined;
  return {
    userMessage,
    history: [],
    userName: identity.userName,
    assistantName: identity.assistantName,
    personaPrompt,
  };
}

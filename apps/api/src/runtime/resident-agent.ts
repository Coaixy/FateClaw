import { randomUUID } from 'node:crypto';
import { admitAiChatRequest } from './ai-chat-admission.js';
import type { InboxRequestResult } from './ipc-payloads.js';
import type { AiChatSubmission } from './request-types.js';

export async function dispatchAiChatPrompt(
  input: AiChatSubmission,
): Promise<InboxRequestResult> {
  const requestId = input.requestId ?? 'aichat-' + randomUUID();
  const result = await admitAiChatRequest(
    input,
    requestId,
    Date.now() + 480000,
    { shared: true, billingReservation: null },
  );
  if (result.rejected)
    return { requestId, status: 'error', text: result.rejected };
  return { requestId, status: 'success', text: '' };
}

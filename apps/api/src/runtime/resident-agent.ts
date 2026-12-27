import { randomUUID } from 'node:crypto';
import { admitAiChatRequest } from './ai-chat-admission.js';
import type { InboxRequestResult } from './ipc-payloads.js';
import type { AiChatSubmission } from './request-types.js';

/** Acknowledgement is issued only after the durable admission transaction commits. */
export async function dispatchAiChatPrompt(
  input: AiChatSubmission,
): Promise<InboxRequestResult> {
  const requestId = input.requestId ?? 'aichat-' + randomUUID();
  const result = await admitAiChatRequest(
    input,
    requestId,
    // A tool may be requested at any point, regardless of input length.
    Date.now() + 480000,
    { shared: true, billingReservation: null },
  );
  if (result.rejected)
    return { requestId, status: 'error', text: result.rejected };
  return { requestId, status: 'success', text: '' };
}

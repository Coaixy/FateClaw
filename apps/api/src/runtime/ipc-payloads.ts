import type { PublicReasonCode } from '@fateclaw/contracts';

import { getSingleAccountIdIfOnlyOne } from '#infrastructure/db';
import type { BillingReservation } from '#modules/billing/plans';
import type { NormalizedRuntimeTokenUsage } from './token-usage.js';
import { InvalidAiChatPayloadError } from '#shared/ipc-errors';
export { InvalidAiChatPayloadError } from '#shared/ipc-errors';

export interface InboxRequestResult {
  requestId: string;
  status: 'success' | 'error';
  text: string;
  assistantMessages?: string[];
  error?: string;
  publicErrorText?: string;
  publicReasonCode?: string;
  metadata?: unknown;
  usage?: NormalizedRuntimeTokenUsage;
  skillContext?: Array<{
    skill: string;
    output: string;
    artifactType?: string;
    artifactTitle?: string;
    artifactData?: unknown;
  }>;
}

export type { LlmRuntimeSnapshot } from '@fateclaw/contracts/agent';
import type { LlmRuntimeSnapshot } from '@fateclaw/contracts/agent';

export interface PendingInboxRequest {
  accountId: string;
  ownerUserId?: string;
  sessionId?: string;
  userMessageId?: string;
  sessionProcessingRequestId?: string;
  llmRuntime?: LlmRuntimeSnapshot;
  billingReservation?: BillingReservation | null;
  concurrencySlotId?: string;
  localAgentLeaseId?: string;
  capacityToken?: string;
  startedAtMs?: number;
  resolve: (result: InboxRequestResult) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}

import type {
  ProgressIpcPayload,
  ResponseIpcPayload,
  SendMessageIpcPayload,
} from '@fateclaw/contracts/agent';
export type {
  AgentCancelRequest as CancelInboxRequestPayload,
  ProgressIpcPayload,
  ResponseIpcPayload,
  SendMessageIpcPayload,
} from '@fateclaw/contracts/agent';

function validIdentityFields(record: Record<string, unknown>): boolean {
  return [
    'accountId',
    'requestId',
    'sessionId',
    'ownerUserId',
    'userMessageId',
    'eventId',
  ].every(
    (field) =>
      record[field] === undefined ||
      (typeof record[field] === 'string' && record[field].length > 0),
  );
}

export function validateMessagePayload(
  payload: unknown,
): payload is SendMessageIpcPayload {
  if (!payload || typeof payload !== 'object') {
    return false;
  }

  const record = payload as Record<string, unknown>;
  return (
    record.type === 'message' &&
    typeof record.text === 'string' &&
    validIdentityFields(record)
  );
}

export function validateProgressPayload(
  payload: unknown,
): payload is ProgressIpcPayload {
  if (!payload || typeof payload !== 'object') {
    return false;
  }

  const record = payload as Record<string, unknown>;
  return (
    record.type === 'progress' &&
    typeof record.text === 'string' &&
    validIdentityFields(record)
  );
}

export function validateResponsePayload(
  payload: unknown,
): payload is ResponseIpcPayload {
  if (!payload || typeof payload !== 'object') {
    return false;
  }

  const record = payload as Record<string, unknown>;
  return (
    record.type === 'response' &&
    validIdentityFields(record) &&
    typeof record.requestId === 'string' &&
    typeof record.text === 'string' &&
    (record.status === 'success' || record.status === 'error')
  );
}

export function buildAiChatErrorResponsePayload(params: {
  accountId: string;
  requestId: string;
  sessionId?: string;
  userMessageId?: string;
  ownerUserId?: string;
  publicErrorText: string;
  error: string;
  reasonCode: PublicReasonCode;
  usage?: ResponseIpcPayload['usage'];
  syntheticTerminal?: boolean;
}): ResponseIpcPayload {
  return {
    type: 'response',
    accountId: params.accountId,
    requestId: params.requestId,
    sessionId: params.sessionId,
    userMessageId: params.userMessageId,
    ownerUserId: params.ownerUserId,
    status: 'error',
    text: params.publicErrorText,
    error: params.error,
    publicErrorText: params.publicErrorText,
    publicReasonCode: params.reasonCode,
    timestamp: new Date().toISOString(),
    usage: params.usage,
    ...(params.syntheticTerminal
      ? { metadata: { synthetic_terminal: true } }
      : {}),
  };
}

export async function resolveAccountId(
  explicitAccountId: unknown,
  fallbackAccountId?: string,
): Promise<string | null> {
  if (typeof explicitAccountId === 'string' && explicitAccountId.trim()) {
    return explicitAccountId.trim();
  }

  if (fallbackAccountId) {
    return fallbackAccountId;
  }

  return getSingleAccountIdIfOnlyOne();
}

export function bindIpcPayloadIdentity<
  T extends SendMessageIpcPayload | ProgressIpcPayload | ResponseIpcPayload,
>(
  payload: T,
  queueAccountId: string | undefined,
  pendingRequests: Map<string, PendingInboxRequest>,
): T {
  const pending = payload.requestId
    ? pendingRequests.get(payload.requestId)
    : undefined;
  const accountId = queueAccountId ?? pending?.accountId ?? payload.accountId;
  if (
    !accountId ||
    (payload.accountId !== undefined && payload.accountId !== accountId) ||
    (pending && pending.accountId !== accountId)
  )
    throw new InvalidAiChatPayloadError('IPC account mismatch');
  const record = payload as SendMessageIpcPayload;
  for (const field of ['sessionId', 'ownerUserId', 'userMessageId'] as const) {
    if (
      pending?.[field] !== undefined &&
      record[field] !== undefined &&
      pending[field] !== record[field]
    )
      throw new InvalidAiChatPayloadError('IPC request context mismatch');
  }
  return {
    ...payload,
    accountId,
    ...(pending?.sessionId ? { sessionId: pending.sessionId } : {}),
    ...(pending?.ownerUserId ? { ownerUserId: pending.ownerUserId } : {}),
    ...(pending?.userMessageId ? { userMessageId: pending.userMessageId } : {}),
  };
}

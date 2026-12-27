import type { LlmRuntimeSnapshot } from '@fateclaw/contracts/agent';
import { LOW_BALANCE_CONCURRENCY_THRESHOLD_COINS } from '#infrastructure/config';
import { getUserByAccountId, getUserById } from '#infrastructure/db';
import { logger } from '#infrastructure/logger';
import { admitAgentRequest } from '#infrastructure/repositories/agent-requests-repository';
import { getRequestWalletSnapshot } from '#modules/billing/wallet';
import {
  reserveBillingForRequest,
  type BillingReservation,
} from '#modules/billing/plans';
import { getUserIdFromWebChatRuntimeId } from '#modules/chat/web-chat-runtime';
import {
  resolveUserLlmRuntime,
  type EffectiveLlmRuntimeConfig,
} from '#modules/system/system-config';
import type { User } from '#shared/types';
import {
  LOW_BALANCE_CONCURRENCY_MESSAGE,
  tryAcquirePerUserMeteredSlot,
} from './metered-request-slots.js';
import type { AiChatSubmission } from './request-types.js';

export interface ChatAdmissionState {
  billingReservation: BillingReservation | null;
  executionId?: string;
  shared?: boolean;
}

async function resolveLlmRuntimeSnapshot(
  userId: string,
): Promise<LlmRuntimeSnapshot> {
  const runtime = await resolveUserLlmRuntime(userId);
  return llmRuntimeToSnapshot(runtime);
}

export function llmRuntimeToSnapshot(
  runtime: EffectiveLlmRuntimeConfig,
): LlmRuntimeSnapshot {
  return {
    poolKey: runtime.poolKey,
    poolRevision: runtime.poolRevision,
    source: runtime.source,
    billingMode: runtime.billingMode,
    modelConfigId: runtime.modelConfigId,
    piApi: runtime.piApi,
    model: runtime.model,
    contextWindowTokens: runtime.contextWindowTokens,
    maxOutputTokens: runtime.maxOutputTokens,
    thinkingLevel: runtime.thinkingLevel,
    apiKey: runtime.secret,
    baseUrl: runtime.baseUrl || undefined,
    authMode: runtime.authMode,
    providerKey: runtime.providerKey,
    poolNodes: runtime.poolNodes,
    inputTokenPricePerMillionCoins: runtime.inputTokenPricePerMillionCoins,
    outputTokenPricePerMillionCoins: runtime.outputTokenPricePerMillionCoins,
  };
}

async function getOwnerByRuntimeId(
  runtimeId: string,
): Promise<User | undefined> {
  const webUserId = getUserIdFromWebChatRuntimeId(runtimeId);
  return webUserId ? getUserById(webUserId) : getUserByAccountId(runtimeId);
}

export async function admitAiChatRequest(
  input: AiChatSubmission,
  requestId: string,
  deadlineAtMs: number,
  state: ChatAdmissionState,
) {
  const ownerUserId =
    input.walletSnapshot?.userId ??
    (await getOwnerByRuntimeId(input.accountId))?.id;
  if (!ownerUserId) {
    // 未绑定平台用户的账号不应消费 token：拒绝并明确日志，避免无追踪计费泄漏。
    logger.warn(
      { accountId: input.accountId, kind: 'ai-chat' },
      '收件箱请求被拒绝：账号未绑定到平台用户',
    );
    return { rejected: '账号未绑定平台用户，无法处理 AI 请求' } as const;
  }
  const llmRuntime = input.llmRuntime
    ? llmRuntimeToSnapshot(input.llmRuntime)
    : await resolveLlmRuntimeSnapshot(ownerUserId);
  // Only new metered turns are admitted. Previously admitted requests keep
  // their original price snapshots during recovery and settlement.
  if (
    llmRuntime.source !== 'official' ||
    llmRuntime.poolKey === 'benefit' ||
    llmRuntime.billingMode !== 'metered'
  )
    return { rejected: '当前仅支持按量计费，请刷新后再试。' } as const;
  const walletSnapshot =
    input.walletSnapshot ?? (await getRequestWalletSnapshot(ownerUserId));
  // Limit simultaneous unbilled exposure across sessions before allocating work.
  if (
    !state.shared &&
    walletSnapshot.wallet.availableCoins <
      LOW_BALANCE_CONCURRENCY_THRESHOLD_COINS
  ) {
    const slotAcquired = await tryAcquirePerUserMeteredSlot({
      userId: ownerUserId,
      requestId,
      limit: 1,
    });
    if (!slotAcquired) {
      logger.info(
        {
          accountId: input.accountId,
          ownerUserId,
          requestId,
          availableCoins: walletSnapshot.wallet.availableCoins,
        },
        'AI Chat 低余额用户已有 metered 请求在跑，拒绝并发新请求',
      );
      return { rejected: LOW_BALANCE_CONCURRENCY_MESSAGE } as const;
    }
  }

  const admissionInput = { ...input, walletSnapshot };
  const register = (client?: import('pg').PoolClient) =>
    reserveBillingForRequest({
      maxChargeCoins: input.maxChargeCoins,
      userId: ownerUserId,
      requestId,
      runtime: llmRuntime,
      wallet: walletSnapshot.wallet,
      client,
    });
  if (state.executionId) {
    state.billingReservation = await register();
  } else {
    let reservation: BillingReservation | null = null;
    state.executionId = await admitAgentRequest({
      input: admissionInput,
      shared: state.shared,
      requestId,
      ownerUserId,
      runtime: llmRuntime,
      deadlineAt: deadlineAtMs,
      registerBilling: async (client) => {
        reservation = await register(client);
      },
    });
    state.billingReservation = reservation;
  }
  input.capabilities = admissionInput.capabilities;
  input.memoryScope = admissionInput.memoryScope;
  input.piSessionBase = admissionInput.piSessionBase;
  return { ownerUserId, llmRuntime, executionId: state.executionId };
}

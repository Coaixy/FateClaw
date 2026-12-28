import crypto from 'node:crypto';

import { isRechargeAmount } from '@fateclaw/contracts/billing';
import type {
  AdminRechargePaymentConfigDto,
  AdminRechargePaymentConfigUpdateDto,
  CreateRechargeOrderResponseDto,
  RechargeOrderDto,
  RechargeStatsDto,
} from '@fateclaw/contracts/billing';

import {
  getRechargePaymentConfig,
  getRechargeOrderByTradeId,
  getRechargeOrderByTradeIdForUser,
  getRechargeStatsByUserId,
  getUserById,
  insertRechargeOrder,
  listRechargeOrdersByUserId,
  markRechargeOrderFailed,
  markRechargeOrderPaymentCreated,
  settleRechargeOrderPaid,
  updateRechargePaymentConfig,
  type RechargeOrderRow,
  type RechargePaymentConfigRow,
  type RechargePayType,
} from '#infrastructure/db';
import { logger } from '#infrastructure/logger';
import {
  toRechargeOrderDto,
  toRechargeOrdersDto,
  toRechargeStatsDto,
} from '#contracts-adapter/billing-contract';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import { roundCoinsToCents } from '#shared/balance-coins';
import {
  createEpayPayment,
  isSafeEpayUrlPrefix,
  queryEpayOrder,
  verifyEpayNotification,
  type EpayConfig,
} from './epay-client.js';

export interface RechargeCallbackUrls {
  notifyUrl: string;
  returnUrl: string;
}

interface ParsedRechargeAmount {
  amountCoins: number;
  providerMoney: string;
}

type EpayBaseConfig = Pick<
  EpayConfig,
  | 'urlPrefix'
  | 'platformId'
  | 'merchantPrivateKey'
  | 'platformPublicKey'
  | 'merchantKey'
>;

function resolveEpayBaseConfig(
  paymentConfig: RechargePaymentConfigRow,
): EpayBaseConfig | null {
  if (
    !paymentConfig.enabled ||
    !paymentConfig.epay_url_prefix.trim() ||
    !isSafeEpayUrlPrefix(paymentConfig.epay_url_prefix) ||
    !paymentConfig.epay_platform_id ||
    paymentConfig.epay_platform_id <= 0 ||
    !paymentConfig.epay_merchant_private_key.trim() ||
    !paymentConfig.epay_platform_public_key.trim() ||
    !paymentConfig.epay_merchant_key.trim()
  ) {
    return null;
  }

  return {
    urlPrefix: paymentConfig.epay_url_prefix.trim(),
    platformId: paymentConfig.epay_platform_id,
    merchantPrivateKey: paymentConfig.epay_merchant_private_key,
    platformPublicKey: paymentConfig.epay_platform_public_key,
    merchantKey: paymentConfig.epay_merchant_key,
  };
}

function isHttpUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === 'http:' || url.protocol === 'https:';
}

function resolveEpayConfig(
  paymentConfig: RechargePaymentConfigRow,
  callbackUrls: RechargeCallbackUrls,
): EpayConfig | null {
  const baseConfig = resolveEpayBaseConfig(paymentConfig);
  if (
    !baseConfig ||
    !isHttpUrl(callbackUrls.notifyUrl) ||
    !isHttpUrl(callbackUrls.returnUrl)
  ) {
    return null;
  }

  return {
    ...baseConfig,
    notifyUrl: callbackUrls.notifyUrl,
    returnUrl: callbackUrls.returnUrl,
  };
}

function parseRechargeAmount(
  raw: unknown,
  paymentConfig: Pick<RechargePaymentConfigRow, 'min_coins' | 'max_coins'>,
  opts: { enforceRange?: boolean } = { enforceRange: true },
): ParsedRechargeAmount | string {
  const source =
    typeof raw === 'number' && Number.isFinite(raw)
      ? String(raw)
      : typeof raw === 'string'
        ? raw.trim()
        : '';
  if (!isRechargeAmount(source)) {
    return '补充积分金额必须是正数，最多 2 位小数';
  }

  const numericAmount = Number(source);
  const amountCoins = roundCoinsToCents(numericAmount);
  const minCoins = Number(paymentConfig.min_coins);
  const maxCoins = Number(paymentConfig.max_coins);

  if (
    opts.enforceRange !== false &&
    (amountCoins < minCoins || amountCoins > maxCoins)
  ) {
    return `补充积分金额仅支持 ${paymentConfig.min_coins} - ${paymentConfig.max_coins} 积分`;
  }

  return {
    amountCoins,
    providerMoney: amountCoins.toFixed(2),
  };
}

function normalizePayType(raw: unknown): RechargePayType | null {
  if (raw === 'alipay') return 'alipay';
  if (raw === 'wechat' || raw === 'wxpay') return 'wechat';
  return null;
}

function isSuccessfulEpayNotification(
  payload: Record<string, string>,
): boolean {
  const status = payload.status;
  if (status?.trim() === '1') return true;

  return payload.trade_status?.trim().toUpperCase() === 'TRADE_SUCCESS';
}

function generateRechargeTradeId(): string {
  return `rc${Date.now()}${crypto.randomInt(100000, 1000000)}`;
}

function ensureStringRecord(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(input as Record<string, unknown>)
      .filter(([, value]) => value !== undefined && value !== null)
      .map(([key, value]) => [key, String(value)]),
  );
}

function validateProviderAmount(
  order: RechargeOrderRow,
  paymentConfig: Pick<RechargePaymentConfigRow, 'min_coins' | 'max_coins'>,
  providerMoney: string | undefined,
): ServiceResult<null> {
  if (!providerMoney) return ok(null);
  const parsed = parseRechargeAmount(providerMoney, paymentConfig, {
    enforceRange: false,
  });
  if (typeof parsed === 'string') {
    return fail(400, '支付平台返回的金额格式异常');
  }
  if (parsed.amountCoins !== roundCoinsToCents(order.amount_coins)) {
    return fail(409, '支付金额和补充积分订单不一致，请联系管理员处理');
  }
  return ok(null);
}

export function toAdminRechargePaymentConfigDto(
  row: RechargePaymentConfigRow,
  callbackUrls: RechargeCallbackUrls,
): AdminRechargePaymentConfigDto {
  return {
    enabled: row.enabled,
    min_coins: row.min_coins,
    max_coins: row.max_coins,
    epay_url_prefix: row.epay_url_prefix,
    epay_platform_id: row.epay_platform_id,
    has_merchant_private_key: Boolean(row.epay_merchant_private_key.trim()),
    epay_platform_public_key: row.epay_platform_public_key,
    has_merchant_key: Boolean(row.epay_merchant_key.trim()),
    notify_url: callbackUrls.notifyUrl,
    return_url: callbackUrls.returnUrl,
    updated_at: row.updated_at,
  };
}

export async function getAdminRechargePaymentConfig(
  callbackUrls: RechargeCallbackUrls,
): Promise<AdminRechargePaymentConfigDto> {
  return toAdminRechargePaymentConfigDto(
    await getRechargePaymentConfig(),
    callbackUrls,
  );
}

export async function updateAdminRechargePaymentConfig(
  input: AdminRechargePaymentConfigUpdateDto,
  callbackUrls: RechargeCallbackUrls,
): Promise<ServiceResult<AdminRechargePaymentConfigDto>> {
  if (input.enabled && !isSafeEpayUrlPrefix(input.epay_url_prefix)) {
    return fail(400, '请填写有效的 HTTPS 支付网关地址');
  }
  const saved = await updateRechargePaymentConfig({
    enabled: input.enabled,
    minCoins: input.min_coins,
    maxCoins: input.max_coins,
    epayUrlPrefix: input.epay_url_prefix.trim(),
    epayPlatformId: input.epay_platform_id,
    epayMerchantPrivateKey: input.epay_merchant_private_key,
    epayPlatformPublicKey: input.epay_platform_public_key,
    epayMerchantKey: input.epay_merchant_key,
    notifyUrl: callbackUrls.notifyUrl,
    returnUrl: callbackUrls.returnUrl,
  });
  if (!saved) {
    return fail(400, '请为当前网关和商户填写商户私钥与查询密钥');
  }
  return ok(toAdminRechargePaymentConfigDto(saved, callbackUrls));
}

export async function createRechargeOrderForUser(input: {
  userId: string;
  amountCoins: unknown;
  payType: unknown;
  clientIp: string;
  callbackUrls: RechargeCallbackUrls;
}): Promise<ServiceResult<CreateRechargeOrderResponseDto>> {
  const paymentConfig = await getRechargePaymentConfig();
  const config = resolveEpayConfig(paymentConfig, input.callbackUrls);
  if (!config) {
    return fail(503, '补充积分暂未开放，请联系管理员配置支付');
  }

  const payType = normalizePayType(input.payType);
  if (!payType) {
    return fail(400, '支付方式仅支持支付宝或微信');
  }

  const parsedAmount = parseRechargeAmount(input.amountCoins, paymentConfig);
  if (typeof parsedAmount === 'string') {
    return fail(400, parsedAmount);
  }

  const user = await getUserById(input.userId);
  if (!user) {
    return fail(404, '用户不存在');
  }

  const tradeId = generateRechargeTradeId();
  await insertRechargeOrder({
    id: `ro-${crypto.randomUUID()}`,
    userId: user.id,
    tradeId,
    payType,
    amountCoins: parsedAmount.amountCoins,
    metadata: {
      client_ip: input.clientIp,
    },
  });

  try {
    const response = await createEpayPayment(config, {
      tradeId,
      name: `命枢补充积分 ${parsedAmount.amountCoins} 积分`,
      money: parsedAmount.providerMoney,
      payType,
      clientIp: input.clientIp || '127.0.0.1',
    });

    if (response.code !== 0 || !response.pay_info) {
      const reason = response.msg || '创建支付单失败';
      await markRechargeOrderFailed(tradeId, reason);
      return fail(502, reason);
    }

    const order = await markRechargeOrderPaymentCreated({
      tradeId,
      providerTradeId: response.trade_no ?? null,
      payUrl: response.pay_info,
      metadata: {
        provider_create_response: {
          code: response.code,
          trade_no: response.trade_no ?? null,
          pay_type: response.pay_type ?? null,
          timestamp: response.timestamp ?? null,
        },
      },
    });

    return ok({
      order: toRechargeOrderDto(order),
      pay_url: order.pay_url ?? response.pay_info,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '创建支付单失败';
    await markRechargeOrderFailed(tradeId, message);
    logger.warn({ err, tradeId }, '创建充值支付单失败');
    return fail(502, '创建支付单失败，请稍后重试');
  }
}

export async function listRechargeOrdersForUser(
  userId: string,
): Promise<ServiceResult<RechargeOrderDto[]>> {
  const user = await getUserById(userId);
  if (!user) {
    return fail(404, '用户不存在');
  }
  return ok(toRechargeOrdersDto(await listRechargeOrdersByUserId(user.id, 20)));
}

export async function getRechargeStatsForUser(
  userId: string,
): Promise<ServiceResult<RechargeStatsDto>> {
  const user = await getUserById(userId);
  if (!user) {
    return fail(404, '用户不存在');
  }
  const [stats, config] = await Promise.all([
    getRechargeStatsByUserId(user.id),
    getRechargePaymentConfig(),
  ]);
  return ok(
    toRechargeStatsDto(
      stats,
      resolveEpayBaseConfig(config)
        ? {
            min_coins: Number(config.min_coins),
            max_coins: Number(config.max_coins),
          }
        : null,
    ),
  );
}

export async function syncRechargeOrderForUser(input: {
  userId: string;
  tradeId: string;
}): Promise<ServiceResult<RechargeOrderDto>> {
  const order = await getRechargeOrderByTradeIdForUser(
    input.userId,
    input.tradeId,
  );
  if (!order) {
    return fail(404, '补充积分订单不存在');
  }
  if (order.status === 'paid') {
    return ok(toRechargeOrderDto(order));
  }

  const paymentConfig = await getRechargePaymentConfig();
  const config = resolveEpayBaseConfig(paymentConfig);
  if (!config) {
    return ok(toRechargeOrderDto(order));
  }

  try {
    const response = await queryEpayOrder(config, order.trade_id);
    if (response.code !== 1) {
      logger.warn(
        {
          tradeId: input.tradeId,
          providerCode: response.code,
          providerMessage: response.msg,
        },
        '查询充值单支付状态失败，保留本地状态',
      );
      return ok(toRechargeOrderDto(order));
    }
    if (response.status !== 1) {
      return ok(toRechargeOrderDto(order));
    }

    const amountCheck = validateProviderAmount(
      order,
      paymentConfig,
      response.money,
    );
    if (!amountCheck.ok) {
      return amountCheck;
    }

    const settled = await settleRechargeOrderPaid({
      tradeId: order.trade_id,
      providerTradeId: response.trade_no ?? order.provider_trade_id,
      payType: normalizePayType(response.type) ?? order.pay_type,
      notifyPayload: { source: 'manual_sync', response },
    });
    return ok(toRechargeOrderDto(settled));
  } catch (err) {
    logger.warn(
      { err, tradeId: input.tradeId },
      '同步充值单状态失败，保留本地状态',
    );
    return ok(toRechargeOrderDto(order));
  }
}

export async function handleRechargeNotification(
  rawPayload: unknown,
): Promise<ServiceResult<RechargeOrderDto>> {
  const paymentConfig = await getRechargePaymentConfig();
  const config = resolveEpayBaseConfig(paymentConfig);
  if (!config) {
    return fail(503, '补充积分暂未开放');
  }

  const payload = ensureStringRecord(rawPayload);
  if (!verifyEpayNotification(config.platformPublicKey, payload)) {
    return fail(400, '充值通知验签失败');
  }

  const tradeId = payload.out_trade_no;
  if (!tradeId) {
    return fail(400, '充值通知缺少订单号');
  }
  if (payload.pid && Number(payload.pid) !== config.platformId) {
    return fail(400, '充值通知商户号不匹配');
  }

  const order = await getRechargeOrderByTradeId(tradeId);
  if (!order) {
    return fail(404, '补充积分订单不存在');
  }

  if (!isSuccessfulEpayNotification(payload)) {
    return ok(toRechargeOrderDto(order));
  }

  const amountCheck = validateProviderAmount(
    order,
    paymentConfig,
    payload.money,
  );
  if (!amountCheck.ok) {
    return amountCheck;
  }

  const settled = await settleRechargeOrderPaid({
    tradeId,
    providerTradeId:
      payload.trade_no || payload.api_trade_no || payload.bill_trade_no || null,
    payType: normalizePayType(payload.type) ?? order.pay_type,
    notifyPayload: payload,
  });

  return ok(toRechargeOrderDto(settled));
}

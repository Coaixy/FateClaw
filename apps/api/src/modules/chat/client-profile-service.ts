// Historical chart context and admin records remain readable.
import type {
  ClientProfileDto,
  ClientStatusDto,
} from '@fateclaw/contracts/chat';
import { getClientProfile } from '#infrastructure/db';
import type { DbQueryable } from '#infrastructure/db-pool';
import type { ClientProfile } from '#shared/types';

/** 合法客户状态集合。 */
const VALID_CLIENT_STATUSES: ReadonlySet<string> = new Set([
  'vip',
  'follow_up',
  'done',
]);

/**
 * 归一化客户状态：仅接受 vip/follow_up/done，其余（含空/脏值）落为 null。
 *
 * @remarks 同时用于入参兜底和行→DTO 映射，故接受宽松的 string 输入。
 */
function normalizeStatus(
  status: string | null | undefined,
): ClientStatusDto | null {
  return status && VALID_CLIENT_STATUSES.has(status)
    ? (status as ClientStatusDto)
    : null;
}

/**
 * 归一化标签数组：去首尾空白、丢空串、去重，单标签截断 20 字，最多 12 个。
 *
 * @remarks 入库与出参均兜底，避免脏标签；非数组输入按空数组处理。
 */
function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().slice(0, 20);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= 12) break;
  }
  return result;
}

export function toClientProfileDto(profile: ClientProfile): ClientProfileDto {
  return {
    id: profile.id,
    name: profile.name,
    gender:
      profile.gender === '男' || profile.gender === '女'
        ? profile.gender
        : null,
    solar_date: profile.solar_date ?? null,
    hour: profile.hour ?? null,
    minute: profile.minute ?? null,
    birthplace: profile.birthplace ?? null,
    notes: profile.notes ?? null,
    tags: normalizeTags(profile.tags),
    status: normalizeStatus(profile.status),
    created_at: profile.created_at,
    updated_at: profile.updated_at,
    last_session_at: null,
  };
}

/** 判断排盘输入里某个键是否已带有效值（非空、非空串）。 */
function hasInputValue(input: Record<string, unknown>, key: string): boolean {
  const value = input[key];
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

/**
 * 用客户档案的生辰信息预填排盘输入。
 *
 * @param userId 客户归属用户 ID（owner 隔离）。
 * @param clientId 关联的客户档案 id；为空时直接返回原输入。
 * @param baseInput 本轮排盘输入。
 * @returns 合并后的排盘输入；本轮已填的字段优先，客户档案只补空缺。
 *
 * @remarks 字段名对齐 paipan-registry 的 bazi-paipan：solarDate/hour/minute/gender。
 *          客户档案不存在、无权限或缺少对应字段时按可用字段尽力补全，不抛错。
 */
export async function applyClientProfilePrefill(
  userId: string,
  clientId: string | undefined,
  baseInput: Record<string, unknown>,
  db?: DbQueryable,
): Promise<Record<string, unknown>> {
  if (!clientId) return baseInput;

  const profile = await getClientProfile(clientId, userId, db);
  if (!profile) return baseInput;

  const merged: Record<string, unknown> = { ...baseInput };
  // 仅在本轮未提供该字段时，用客户档案补全；本轮输入始终优先。
  if (!hasInputValue(merged, 'solarDate') && profile.solar_date) {
    merged.solarDate = profile.solar_date;
  }
  if (!hasInputValue(merged, 'hour') && profile.hour !== null) {
    merged.hour = profile.hour;
  }
  if (!hasInputValue(merged, 'minute') && profile.minute !== null) {
    merged.minute = profile.minute;
  }
  if (!hasInputValue(merged, 'gender') && profile.gender) {
    merged.gender = profile.gender;
  }
  return merged;
}

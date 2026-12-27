import type {
  ClientProfileDto,
  ClientStatusDto,
} from '@fateclaw/contracts/chat';
import { getClientProfile } from '#infrastructure/db';
import type { DbQueryable } from '#infrastructure/db-pool';
import type { ClientProfile } from '#shared/types';

const VALID_CLIENT_STATUSES: ReadonlySet<string> = new Set([
  'vip',
  'follow_up',
  'done',
]);

function normalizeStatus(
  status: string | null | undefined,
): ClientStatusDto | null {
  return status && VALID_CLIENT_STATUSES.has(status)
    ? (status as ClientStatusDto)
    : null;
}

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

function hasInputValue(input: Record<string, unknown>, key: string): boolean {
  const value = input[key];
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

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

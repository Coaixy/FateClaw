import type { PaipanPreviewResponse } from '@/features/paipan/api';
import { PAIPAN_SKILLS } from './utils/display';

export const STAGE_GUEST_CHAT = 'letfate:stage-guest-chat';
const claimKey = 'letfate:unclaimed-preview';
const key = 'fateclaw:ai-chat:pending-input';
export interface GuestPreview {
  previewResult: PaipanPreviewResponse;
  draft: Record<string, unknown>;
  openLine?: number;
}

interface Transfer {
  question: string;
  previewId?: string;
  expiresAt: number;
  owner?: string;
  guestPreview?: GuestPreview;
}

function parse(storage: Storage): Transfer | null {
  const raw = storage.getItem(key);
  if (!raw) return null;
  try {
    const record: Transfer = JSON.parse(raw);
    if (
      typeof record?.question === 'string' &&
      Number.isFinite(record.expiresAt) &&
      record.expiresAt > Date.now() &&
      (!record.previewId || typeof record.previewId === 'string')
    )
      return record;
  } catch {
    /* Expire legacy unscoped drafts. */
  }
  storage.removeItem(key);
  return null;
}
export function stageLoginDraft(
  question: string,
  handoff?: { previewId: string; expiresAt: string } | GuestPreview,
) {
  const preview =
    handoff && 'previewResult' in handoff ? handoff.previewResult : handoff;
  const guestPreview =
    handoff &&
    'previewResult' in handoff &&
    PAIPAN_SKILLS.has(handoff.previewResult.skillContextEntry.skill)
      ? handoff
      : undefined;
  const expiresAt = Math.min(
    Date.now() + 30 * 60000,
    preview ? Date.parse(preview.expiresAt) : Infinity,
  );
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify({
        question,
        previewId: preview?.previewId,
        expiresAt,
        guestPreview,
      }),
    );
    return true;
  } catch {
    return false;
  }
}

// Returning without signing in consumes the same short-lived transfer. Never
// expose a preview that has already been claimed by an account.
export function takeGuestPreview(): GuestPreview | null {
  try {
    const transfer = parse(sessionStorage);
    sessionStorage.removeItem(key);
    const saved = transfer?.guestPreview;
    if (
      !transfer?.previewId ||
      transfer.owner !== undefined ||
      saved?.previewResult?.previewId !== transfer.previewId ||
      !PAIPAN_SKILLS.has(saved.previewResult.skillContextEntry?.skill) ||
      !saved.draft ||
      typeof saved.draft !== 'object'
    )
      return null;
    return saved;
  } catch {
    return null;
  }
}

export function readPendingPreview(
  owner: string,
): Pick<Transfer, 'previewId' | 'expiresAt'> | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(claimKey) ?? 'null');
    if (
      saved?.owner === owner &&
      typeof saved.previewId === 'string' &&
      saved.previewId &&
      Number.isFinite(saved.expiresAt) &&
      saved.expiresAt > Date.now()
    )
      return saved;
    sessionStorage.removeItem(claimKey);
  } catch {
    /* The initial handoff can still be used without persistent storage. */
  }
  return null;
}
export function finishPendingPreview(id: string) {
  try {
    if (
      JSON.parse(sessionStorage.getItem(claimKey) ?? 'null')?.previewId === id
    )
      sessionStorage.removeItem(claimKey);
  } catch {
    /* best effort */
  }
}
export function clearLoginDraft() {
  try {
    sessionStorage.removeItem(claimKey);
    sessionStorage.removeItem(key);
  } catch {
    /* No persisted handoff is available. */
  }
}
export function bindLoginDraft(owner: string) {
  try {
    const transfer = parse(sessionStorage);
    if (!transfer || transfer.owner) {
      clearLoginDraft();
      return;
    }
    delete transfer.guestPreview;
    sessionStorage.setItem(key, JSON.stringify({ ...transfer, owner }));
  } catch {
    clearLoginDraft();
  }
}
export function takeLoginDraft(owner: string): Transfer | null {
  try {
    const transfer = parse(sessionStorage);
    sessionStorage.removeItem(key);
    if (transfer?.owner !== owner) return null;
    if (transfer.previewId) {
      try {
        sessionStorage.setItem(
          claimKey,
          JSON.stringify({
            owner,
            previewId: transfer.previewId,
            expiresAt: transfer.expiresAt,
          }),
        );
      } catch {
        /* Keep the in-memory handoff if storage filled up. */
      }
    }
    return transfer;
  } catch {
    return null;
  }
}

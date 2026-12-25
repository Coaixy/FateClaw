const key = 'fateclaw:ai-chat:pending-input';
interface Transfer {
  question: string;
  previewId?: string;
  expiresAt: number;
  owner?: string;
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
  preview?: { previewId: string; expiresAt: string },
) {
  const expiresAt = Math.min(
    Date.now() + 30 * 60000,
    preview ? Date.parse(preview.expiresAt) : Infinity,
  );
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify({ question, previewId: preview?.previewId, expiresAt }),
    );
    return true;
  } catch {
    return false;
  }
}
export function clearLoginDraft() {
  try {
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
    sessionStorage.setItem(key, JSON.stringify({ ...transfer, owner }));
  } catch {
    clearLoginDraft();
  }
}
export function takeLoginDraft(owner: string): Transfer | null {
  try {
    const transfer = parse(sessionStorage);
    sessionStorage.removeItem(key);
    return transfer?.owner === owner ? transfer : null;
  } catch {
    return null;
  }
}

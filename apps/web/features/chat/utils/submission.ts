// The server owns the actual message. The tab only needs a receipt key and
// a digest to distinguish a retry from the user's next deliberate message.
type Pending = { id: string; digest: string; created: number };
const pending = new Map<string, Pending>();
function read(key: string) {
  const value = pending.get(key);
  if (value) return value;
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? 'null') as Pending | null;
  } catch {
    return null;
  }
}
function keyFor(user: string, session: string) {
  return 'letfate:pending:' + JSON.stringify([user, session]);
}
export function acknowledgeSubmission(
  user: string | undefined,
  session: string,
  id: string | undefined,
) {
  if (!user || !id) return;
  const key = keyFor(user, session);
  if (read(key)?.id !== id) return;
  pending.delete(key);
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* tab memory works even if storage is unavailable */
  }
}
export async function beginSubmission(
  user: string | undefined,
  session: string,
  data: string,
) {
  const crypto = globalThis.crypto;
  if (!crypto?.randomUUID) return;
  if (!user || !crypto.subtle) return crypto.randomUUID();
  const key = keyFor(user, session);
  const buffer = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(data),
  );
  const digest = Array.from(new Uint8Array(buffer), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('');
  const existing = read(key);
  if (
    existing?.digest === digest &&
    existing.id &&
    Date.now() - existing.created < 86400000
  )
    return existing.id;
  const value = { id: crypto.randomUUID(), digest, created: Date.now() };
  pending.set(key, value);
  try {
    sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* memory fallback */
  }
  return value.id;
}

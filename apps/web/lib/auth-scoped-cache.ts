type CacheClearer = () => void;

const cacheClearers = new Set<CacheClearer>();

function getBrowserStorage(): Storage | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function getAuthTokenSnapshot(): string | null {
  return getBrowserStorage()?.getItem('token') ?? null;
}

export function isAuthTokenSnapshotCurrent(snapshot: string | null): boolean {
  return getAuthTokenSnapshot() === snapshot;
}

export function clearAuthScopedCaches() {
  cacheClearers.forEach((clear) => clear());
}

export function setAuthToken(token: string) {
  getBrowserStorage()?.setItem('token', token);
  clearAuthScopedCaches();
}

export function removeAuthToken() {
  getBrowserStorage()?.removeItem('token');
  clearAuthScopedCaches();
}

export function createAuthScopedInFlightCache<T>({
  maxAgeMs = 0,
}: { maxAgeMs?: number } = {}) {
  let inFlight: { token: string | null; promise: Promise<T> } | undefined;
  let snapshot: { token: string; value: T; expiresAt: number } | undefined;

  const clear = () => {
    inFlight = undefined;
    snapshot = undefined;
  };

  const peek = () => {
    if (
      snapshot &&
      isAuthTokenSnapshotCurrent(snapshot.token) &&
      snapshot.expiresAt > Date.now()
    ) {
      return snapshot.value;
    }
    snapshot = undefined;
    return undefined;
  };

  cacheClearers.add(clear);

  return {
    get(createRequest: () => Promise<T>, { refresh = false } = {}) {
      const token = getAuthTokenSnapshot();
      if (inFlight?.token === token) {
        return inFlight.promise;
      }

      const cached = peek();
      if (!refresh && cached !== undefined) return Promise.resolve(cached);

      const promise = createRequest()
        .then((value) => {
          if (
            maxAgeMs > 0 &&
            token &&
            inFlight?.promise === promise &&
            isAuthTokenSnapshotCurrent(token)
          ) {
            snapshot = { token, value, expiresAt: Date.now() + maxAgeMs };
          }
          return value;
        })
        .finally(() => {
          if (inFlight?.promise === promise) inFlight = undefined;
        });
      inFlight = { token, promise };
      return promise;
    },
    peek,
    clear,
  };
}

export function normalizeAuthRedirect(value: string | null | undefined) {
  const path = value?.trim();
  if (!path || !path.startsWith('/') || path.startsWith('//')) {
    return null;
  }
  if (path === '/login' || path.startsWith('/login?')) {
    return null;
  }
  return path;
}

export function getCurrentAuthReturnPath() {
  if (typeof window === 'undefined') {
    return '/';
  }
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

export function buildLoginHref(nextPath = getCurrentAuthReturnPath()) {
  const redirect = normalizeAuthRedirect(nextPath);
  return redirect ? `/login?next=${encodeURIComponent(redirect)}` : '/login';
}

export function readLoginRedirect(defaultPath: string) {
  if (typeof window === 'undefined') {
    return defaultPath;
  }
  const params = new URLSearchParams(window.location.search);
  return normalizeAuthRedirect(params.get('next')) ?? defaultPath;
}

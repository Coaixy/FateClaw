import type { AdminScope, AdminSession } from '@/lib/admin-api';

function splitHref(href: string): { pathname: string; search: string } {
  const [pathname, ...rest] = href.split('?');
  return {
    pathname,
    search: rest.length > 0 ? `?${rest.join('?')}` : '',
  };
}

export function normalizeAdminPathname(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/')
    ? pathname.slice(0, -1)
    : pathname || '/';
}

export function toAdminDocumentHref(href: string): string {
  const { pathname, search } = splitHref(href);
  const localPathname = normalizeAdminPathname(pathname);
  const normalizedPathname =
    localPathname === '/'
      ? '/'
      : localPathname.endsWith('/')
        ? localPathname
        : `${localPathname}/`;
  return `${normalizedPathname}${search}`;
}

export function replaceAdminDocument(href: string) {
  window.location.replace(toAdminDocumentHref(href));
}

export function hasAdminScope(
  scopes: readonly AdminScope[],
  required: AdminScope,
): boolean {
  return scopes.includes('admin:*') || scopes.includes(required);
}

export function getRequiredAdminScopeForPath(
  pathname: string,
): AdminScope | null {
  const normalizedPathname = normalizeAdminPathname(pathname);
  if (normalizedPathname === '/') return null;
  if (
    normalizedPathname === '/users' ||
    normalizedPathname.startsWith('/users/')
  ) {
    return 'users:read';
  }
  if (
    normalizedPathname === '/messages' ||
    normalizedPathname.startsWith('/messages/')
  ) {
    return 'messages:read';
  }
  return 'admin:*';
}

export function canAdminSessionAccessPath(
  session: Pick<AdminSession, 'scopes'>,
  pathname: string,
): boolean {
  const requiredScope = getRequiredAdminScopeForPath(pathname);
  return requiredScope ? hasAdminScope(session.scopes, requiredScope) : true;
}

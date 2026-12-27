import { normalizeAuthRedirect } from '@/lib/auth-redirect';

export function normalizeReturnTo(value: string | null | undefined) {
  return normalizeAuthRedirect(value);
}

export function appendGuideResume(path: string) {
  const normalized = normalizeReturnTo(path) ?? '/ai-chat';
  const url = new URL(normalized, 'https://fateclaw.local');
  url.searchParams.set('guide', 'resume');
  return `${url.pathname}${url.search}${url.hash}`;
}

export function buildGuideReturnQuery(returnTo = '/ai-chat') {
  const params = new URLSearchParams();
  params.set('returnTo', normalizeReturnTo(returnTo) ?? '/ai-chat');
  params.set('guide', 'resume');
  return params.toString();
}

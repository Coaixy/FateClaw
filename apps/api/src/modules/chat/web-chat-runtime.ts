const WEB_CHAT_RUNTIME_PREFIX = 'web:';

export function getWebChatRuntimeId(userId: string): string {
  return `${WEB_CHAT_RUNTIME_PREFIX}${userId}`;
}

export function isWebChatRuntimeId(value: string): boolean {
  return value.startsWith(WEB_CHAT_RUNTIME_PREFIX);
}

export function getUserIdFromWebChatRuntimeId(value: string): string | null {
  if (!isWebChatRuntimeId(value)) return null;
  const userId = value.slice(WEB_CHAT_RUNTIME_PREFIX.length).trim();
  return userId || null;
}

export const WEB_CHAT_USER_NAME = '我';
export const WEB_CHAT_ASSISTANT_NAME = '守义';

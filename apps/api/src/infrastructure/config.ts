export const DATABASE_URL = process.env.DATABASE_URL || '';
export const REDIS_URL = process.env.REDIS_URL || '';

export const ALIYUN_SMS_ACCESS_KEY_ID =
  process.env.ALIYUN_SMS_ACCESS_KEY_ID || '';
export const ALIYUN_SMS_ACCESS_KEY_SECRET =
  process.env.ALIYUN_SMS_ACCESS_KEY_SECRET || '';
export const ALIYUN_SMS_ENDPOINT = process.env.ALIYUN_SMS_ENDPOINT || '';

const RAW_JWT_SECRET = process.env.JWT_SECRET || '';
const FORBIDDEN_SECRETS = new Set([
  'fateclaw-dev-secret-change-me',
  'change-me',
  'secret',
  'changeme',
]);
const IS_TEST_ENV =
  process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

function assertStrongSecret(name: string, value: string, minLen = 32): void {
  if (IS_TEST_ENV) return;
  if (!value || FORBIDDEN_SECRETS.has(value) || value.length < minLen) {
    throw new Error(
      `${name} 未配置或过弱：必须设置长度 >=${minLen} 的强随机值。可用 \`openssl rand -hex 32\` 生成。`,
    );
  }
}

assertStrongSecret('JWT_SECRET', RAW_JWT_SECRET);
export const JWT_SECRET = RAW_JWT_SECRET || 'test-secret-not-for-production';

const RAW_MANAGER_KEY = process.env.MANAGER_KEY || '';
if (RAW_MANAGER_KEY) {
  assertStrongSecret('MANAGER_KEY', RAW_MANAGER_KEY);
}
export const MANAGER_KEY = RAW_MANAGER_KEY;

const RAW_USER_MANAGER_KEY = process.env.USER_MANAGER_KEY || '';
if (RAW_USER_MANAGER_KEY) {
  assertStrongSecret('USER_MANAGER_KEY', RAW_USER_MANAGER_KEY);
}
export const USER_MANAGER_KEY = RAW_USER_MANAGER_KEY;

function normalizePublicBaseUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (!URL.canParse(trimmed)) return '';
  const url = new URL(trimmed);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
  return `${url.protocol}//${url.host}`;
}

function normalizeAllowedOrigins(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(',')
        .map(normalizePublicBaseUrl)
        .filter((origin) => origin.length > 0),
    ),
  );
}

function normalizeAllowedHost(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const candidate = URL.canParse(trimmed) ? trimmed : `https://${trimmed}`;
  if (!URL.canParse(candidate)) return '';
  const url = new URL(candidate);
  return url.pathname === '/' && !url.search && !url.hash
    ? url.host.toLowerCase()
    : '';
}

function normalizeAllowedHosts(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(',')
        .map(normalizeAllowedHost)
        .filter((host) => host.length > 0),
    ),
  );
}

export const PUBLIC_BASE_URL = normalizePublicBaseUrl(
  process.env.PUBLIC_BASE_URL || '',
);

export const PUBLIC_API_BASE_URL =
  normalizePublicBaseUrl(process.env.PUBLIC_API_BASE_URL || '') ||
  PUBLIC_BASE_URL;

export const PUBLIC_WEB_BASE_URL =
  normalizePublicBaseUrl(process.env.PUBLIC_WEB_BASE_URL || '') ||
  PUBLIC_BASE_URL;

export const ALLOWED_ORIGINS = normalizeAllowedOrigins(
  process.env.ALLOWED_ORIGINS || '',
);

export const PAYMENT_CALLBACK_ALLOWED_HOSTS = normalizeAllowedHosts(
  process.env.PAYMENT_CALLBACK_ALLOWED_HOSTS || '',
);

function parseTrustProxy(raw: string): boolean | string {
  const value = raw.trim();
  if (!value) return 'loopback';
  if (value === 'true') return true;
  if (value === 'false' || /^0+$/.test(value)) return false;
  if (/^\d+$/.test(value)) return 'loopback';
  return value;
}

export const TRUST_PROXY = parseTrustProxy(process.env.TRUST_PROXY || '');

export const LOW_BALANCE_CONCURRENCY_THRESHOLD_COINS = parseFloat(
  process.env.LOW_BALANCE_CONCURRENCY_THRESHOLD_COINS || '5',
);

const RAW_MAX_OVERDRAFT_COINS = parseFloat(
  process.env.MAX_OVERDRAFT_COINS || '50',
);
export const MAX_OVERDRAFT_COINS =
  Number.isFinite(RAW_MAX_OVERDRAFT_COINS) && RAW_MAX_OVERDRAFT_COINS >= 0
    ? RAW_MAX_OVERDRAFT_COINS
    : 50;

export const TIMEZONE =
  process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone;

export const TRACE_RETENTION_DAYS = parseInt(
  process.env.TRACE_RETENTION_DAYS || '7',
  10,
);

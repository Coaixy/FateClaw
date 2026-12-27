import type { FastifyRequest } from 'fastify';

import {
  PAYMENT_CALLBACK_ALLOWED_HOSTS,
  PUBLIC_API_BASE_URL,
  PUBLIC_BASE_URL,
  PUBLIC_WEB_BASE_URL,
} from '#infrastructure/config';

const RECHARGE_NOTIFY_PATH = '/api/billing/recharge/notify';
const RECHARGE_RETURN_PATH = '/wallet/recharge/result';

export interface PaymentCallbackUrls {
  notifyUrl: string;
  returnUrl: string;
}

function firstHeaderValue(value: string | string[] | undefined): string {
  const first = Array.isArray(value) ? value[0] : value;
  return first?.split(',')[0]?.trim() ?? '';
}

function normalizeProtocol(value: string): 'http' | 'https' {
  return value.trim().toLowerCase().replace(/:$/, '') === 'https'
    ? 'https'
    : 'http';
}

function isLocalDevelopmentEnvironment(): boolean {
  return (
    process.env.NODE_ENV === 'development' ||
    process.env.NODE_ENV === 'test' ||
    Boolean(process.env.VITEST)
  );
}

function normalizeRequestHost(value: string): string {
  if (!value || /[\s/@\\?#]/.test(value)) return '';
  const origin = `https://${value}`;
  if (!URL.canParse(origin)) return '';
  const url = new URL(origin);
  if (url.pathname !== '/' || url.search || url.hash) return '';
  return url.host.toLowerCase();
}

function parseHost(host: string): URL | null {
  if (!host || !URL.canParse(`https://${host}`)) return null;
  return new URL(`https://${host}`);
}

function isLocalhostHost(host: string): boolean {
  const url = parseHost(host);
  if (!url) return false;
  const hostname = url.hostname.toLowerCase();
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '127.0.0.1' ||
    hostname === '[::1]'
  );
}

function isAllowedCallbackHost(host: string): boolean {
  const url = parseHost(host);
  if (!url) return false;
  return PAYMENT_CALLBACK_ALLOWED_HOSTS.some(
    (allowedHost) =>
      allowedHost === url.host.toLowerCase() ||
      allowedHost === url.hostname.toLowerCase(),
  );
}

function isTrustedCallbackHost(host: string): boolean {
  if (isAllowedCallbackHost(host)) return true;
  return isLocalDevelopmentEnvironment() && isLocalhostHost(host);
}

function resolveRequestOrigin(request: FastifyRequest): string {
  const forwardedHost = firstHeaderValue(request.headers['x-forwarded-host']);
  const host = normalizeRequestHost(
    forwardedHost || firstHeaderValue(request.headers.host),
  );
  if (!host) return '';
  if (!isTrustedCallbackHost(host)) return '';

  const forwardedProtocol = firstHeaderValue(
    request.headers['x-forwarded-proto'],
  );
  const protocol = forwardedProtocol
    ? normalizeProtocol(forwardedProtocol)
    : request.protocol;

  const origin = `${protocol}://${host}`;
  if (!URL.canParse(origin)) return '';
  const url = new URL(origin);
  return `${url.protocol}//${url.host}`;
}

function buildAbsoluteUrl(origin: string, path: string): string {
  return new URL(path, `${origin}/`).toString();
}

export function resolvePaymentCallbackUrls(
  request: FastifyRequest,
): PaymentCallbackUrls {
  const fallbackOrigin = PUBLIC_BASE_URL || resolveRequestOrigin(request);
  const notifyOrigin = PUBLIC_API_BASE_URL || fallbackOrigin;
  const returnOrigin = PUBLIC_WEB_BASE_URL || fallbackOrigin;
  return {
    notifyUrl: notifyOrigin
      ? buildAbsoluteUrl(notifyOrigin, RECHARGE_NOTIFY_PATH)
      : RECHARGE_NOTIFY_PATH,
    returnUrl: returnOrigin
      ? buildAbsoluteUrl(returnOrigin, RECHARGE_RETURN_PATH)
      : RECHARGE_RETURN_PATH,
  };
}

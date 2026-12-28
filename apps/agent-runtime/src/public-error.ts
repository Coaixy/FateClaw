import type { LlmRuntimeSnapshot } from './types.js';
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function redactExactValue(text: string, value: string | undefined): string {
  const normalized = value?.trim();
  if (!normalized) return text;
  return text.replace(new RegExp(escapeRegExp(normalized), 'g'), '[已脱敏]');
}

function redactLikelyApiKeys(text: string): string {
  return text
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[已脱敏]')
    .replace(/(api[_ -]?key\s*[:=]\s*)\S+/gi, '$1[已脱敏]')
    .replace(/(authorization\s*[:=]\s*bearer\s+)\S+/gi, '$1[已脱敏]');
}

function redactLikelyUrls(text: string): string {
  return text.replace(/https?:\/\/[^\s"'<>]+/gi, '[已脱敏]');
}

export function redactRuntimeSensitiveValues(
  text: string,
  runtime?: LlmRuntimeSnapshot,
): string {
  text = redactLikelyUrls(text);
  for (const config of runtime ? [runtime, ...(runtime.poolNodes ?? [])] : []) {
    text = redactExactValue(
      redactExactValue(text, config.apiKey),
      config.baseUrl,
    );
  }
  return redactLikelyApiKeys(text);
}

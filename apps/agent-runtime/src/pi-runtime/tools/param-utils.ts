export function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function readInteger(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.trunc(value);
}

export function readBoolean(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

export function clampLimit(value: unknown, fallback: number, max: number): number {
  const limit = readInteger(value) ?? fallback;
  if (limit <= 0) return fallback;
  return Math.min(limit, max);
}

export function toJsonOutput(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

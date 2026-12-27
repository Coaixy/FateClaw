export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined;
}

export function recordField(
  record: Record<string, unknown>,
  key: string,
): Record<string, unknown> | undefined {
  return asRecord(record[key]);
}

export function arrayField(
  record: Record<string, unknown>,
  key: string,
): unknown[] {
  const value = record[key];
  return Array.isArray(value) ? value : [];
}

export function scalarText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    const text = String(value).trim();
    return text || undefined;
  }
  return undefined;
}

export function textField(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  return scalarText(record[key]);
}

export function joinText(
  values: Array<string | undefined>,
  separator = ' ',
): string {
  return values
    .filter((value): value is string => Boolean(value))
    .join(separator);
}

export function joinList(values: Array<string | undefined>): string {
  return joinText(values, '、');
}

export function pushSection(
  lines: string[],
  title: string,
  body: Array<string | undefined>,
): void {
  const normalized = body.filter((line): line is string =>
    Boolean(line?.trim()),
  );
  if (normalized.length === 0) return;
  if (lines.length > 0) lines.push('');
  lines.push(`【${title}】`, ...normalized);
}

export function scalarArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(scalarText).filter((item): item is string => Boolean(item));
}

export function recordScalarPairs(record: unknown): string[] {
  if (!isRecord(record)) return [];
  return Object.entries(record).flatMap(([key, value]) => {
    const text = scalarText(value);
    return text ? [`${key}:${text}`] : [];
  });
}

export function formatQueryTime(value: unknown): string | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const year = textField(record, 'year');
  const month = textField(record, 'month');
  const day = textField(record, 'day');
  const hour = textField(record, 'hour');
  const minute = textField(record, 'minute');
  if (!year || !month || !day) return undefined;
  return `${year}年${month}月${day}日${hour ?? '0'}时${minute ?? '0'}分`;
}

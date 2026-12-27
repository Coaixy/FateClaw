import { castMethodName, jingzhanLines } from '@fateclaw/contracts/chat';
import { formatGenericPaipan } from './fallback.js';
import type { PaipanFormatter } from './types.js';
import {
  arrayField,
  asRecord,
  formatQueryTime,
  pushSection,
  recordField,
  textField,
} from './utils.js';

const YAO_LABELS: Record<number, string> = {
  1: '初爻',
  2: '二爻',
  3: '三爻',
  4: '四爻',
  5: '五爻',
  6: '上爻',
};

const YAO_VALUE_LABELS: Record<number, string> = {
  6: '老阴',
  7: '少阳',
  8: '少阴',
  9: '老阳',
};

function movingPositions(gua: Record<string, unknown> | undefined): number[] {
  if (!gua) return [];
  return arrayField(gua, 'yaoList').flatMap((yao) => {
    const record = asRecord(yao);
    if (!record || record.isMoving !== true) return [];
    const position = Number(record.position);
    return Number.isFinite(position) ? [position] : [];
  });
}

function formatGuaSummary(label: string, value: unknown): string | undefined {
  const gua = asRecord(value);
  if (!gua) return undefined;
  const name = textField(gua, 'guaName');
  if (!name) return undefined;
  return `${label}：${name}`;
}

function formatSelectedYaoCi(
  gua: Record<string, unknown>,
  positions: readonly number[],
): string[] {
  const yaoCi = arrayField(gua, 'yaoCi');
  return positions.flatMap((position) => {
    const text = yaoCi[position - 1];
    if (typeof text !== 'string') return [];
    return text ? [`${YAO_LABELS[position] ?? `${position}爻`}：${text}`] : [];
  });
}

function formatScripture(
  label: string,
  value: unknown,
  positions: readonly number[],
): string[] {
  const gua = asRecord(value);
  if (!gua) return [];
  const lines: string[] = [];
  const guaCi = textField(gua, 'guaCi');
  if (guaCi) lines.push(`${label}卦辞：${guaCi}`);
  for (const line of formatSelectedYaoCi(gua, positions)) {
    lines.push(`${label}${line}`);
  }
  return lines;
}

function yaoRecords(
  gua: Record<string, unknown> | undefined,
): Record<string, unknown>[] {
  if (!gua) return [];
  return arrayField(gua, 'yaoList')
    .map(asRecord)
    .filter((yao): yao is Record<string, unknown> => Boolean(yao));
}

function formatYaoValues(
  benGua: Record<string, unknown> | undefined,
  zhiGua: Record<string, unknown> | undefined,
): string[] {
  const zhiList = yaoRecords(zhiGua);
  return yaoRecords(benGua).map((yao) => {
    const position = Number(yao.position);
    const name = YAO_LABELS[position] ?? `${position}爻`;
    const label =
      YAO_VALUE_LABELS[Number(yao.yaoValue)] ??
      textField(yao, 'yaoValue') ??
      '';
    if (yao.isMoving !== true) {
      return label ? `${name}：${label}` : name;
    }
    const zhiYao = zhiList.find((item) => Number(item.position) === position);
    const zhiLabel = zhiYao
      ? YAO_VALUE_LABELS[Number(zhiYao.yaoValue)]
      : undefined;
    return zhiLabel
      ? `${name}：${label}（动，变${zhiLabel}）`
      : `${name}：${label}（动）`;
  });
}

function formatGaoDaoYiDuan(root: Record<string, unknown>): string[] {
  const entry = recordField(root, 'gaoDaoYiDuan');
  if (!entry) return [];
  const lines: string[] = [];
  const intro = textField(entry, 'intro');
  if (intro) lines.push(`本卦总论：${intro}`);
  for (const raw of arrayField(entry, 'movingLines')) {
    const line = asRecord(raw);
    if (!line) continue;
    const position = Number(line.line);
    const label =
      YAO_LABELS[position] ??
      (Number.isFinite(position) ? `${position}爻` : undefined);
    if (!label) continue;
    const title = textField(line, 'title');
    if (title) lines.push(`${label}辞：${title}`);
    const xiang = textField(line, 'xiang');
    if (xiang) lines.push(`${label}象：${xiang}`);
    const commentary = textField(line, 'commentary');
    if (commentary) lines.push(`${label}详解：${commentary}`);
  }
  return lines;
}

export const formatJingzhanPaipan: PaipanFormatter = (artifactData) => {
  const root = asRecord(artifactData);
  if (!root || !recordField(root, 'benGua'))
    return formatGenericPaipan(artifactData);

  const benGua = recordField(root, 'benGua');
  const moves = movingPositions(benGua);
  const reading = jingzhanLines(moves);
  const method =
    castMethodName(root.castSource ?? root.method) ?? textField(root, 'method');
  const lines: string[] = [];

  pushSection(lines, '起卦概要', [
    method ? `起卦方式：${method}` : undefined,
    Array.isArray(root.castNumbers)
      ? '原始报数：' + root.castNumbers.join('、')
      : undefined,
    formatQueryTime(recordField(root, 'queryTime'))
      ? `起卦时间：${formatQueryTime(recordField(root, 'queryTime'))}`
      : undefined,
    textField(root, 'yaoString')
      ? `爻码：${textField(root, 'yaoString')}`
      : undefined,
    moves.length > 0
      ? `动爻：${moves.map((position) => YAO_LABELS[position] ?? `${position}爻`).join('、')}`
      : '动爻：无',
    textField(root, 'explanation')
      ? `取辞提示：${textField(root, 'explanation')}`
      : undefined,
  ]);

  pushSection(lines, '卦象关系', [
    formatGuaSummary('本卦', benGua),
    formatGuaSummary('变卦', recordField(root, 'zhiGua')),
    formatGuaSummary('互卦', recordField(root, 'huGua')),
  ]);
  pushSection(lines, '经文取辞', [
    ...formatScripture('本卦', benGua, reading.changed ? [] : moves),
    ...formatScripture('变卦', recordField(root, 'zhiGua'), reading.positions),
    ...formatScripture('互卦', recordField(root, 'huGua'), []),
  ]);
  pushSection(
    lines,
    '爻值摘要',
    formatYaoValues(benGua, recordField(root, 'zhiGua')),
  );
  pushSection(lines, '高岛易断解读', formatGaoDaoYiDuan(root));
  return lines.join('\n').trim();
};

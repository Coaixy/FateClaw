import { createHash } from 'node:crypto';
import {
  readHexagram,
  type SkillContextEntryDto,
} from '@fateclaw/contracts/chat';
import { DirectPaipanError } from './paipan-errors.js';
import { formatOfficialPaipan } from './paipan-formatters.js';

// Bump this internal calculator revision when changing output semantics.
// Public product version stays V2. The digest identifies a receipt, not ownership.
export const chartEngine = 'v2-20261227';
function stable(value: unknown) {
  return JSON.stringify(value, (_key, v) => {
    if (typeof v === 'number' && !Number.isFinite(v)) invalid();
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((key) => [key, v[key]]),
    );
  });
}
function invalid(): never {
  throw new DirectPaipanError(
    'PAIPAN.EXECUTION_FAILED',
    '排盘结果不完整或与输入不符，本次未保存。',
    500,
  );
}
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const string = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
const size = (v: unknown) => Object.keys(record(v)).length;
export function fingerprint(value: unknown) {
  return createHash('sha256').update(stable(value)).digest('hex');
}
function validate(
  skill: string,
  input: Record<string, unknown>,
  data: unknown,
) {
  const d = record(data);
  switch (skill) {
    case 'iching-paipan':
    case 'jingzhan-paipan': {
      const cast = readHexagram({
        skill,
        sourceMessageId: '',
        source: 'official_paipan',
        promptText: '',
        artifactData: d,
      });
      if (
        !cast ||
        d.method !== input.method ||
        (input.method === 'manual' && cast.code !== input.yao)
      )
        invalid();
      const time = record(d.queryTime);
      const stamp = String(input.datetime)
        .split(/[- T:]/)
        .map(Number);
      if (
        ['year', 'month', 'day', 'hour', 'minute'].some(
          (k, i) => time[k] !== stamp[i],
        )
      )
        invalid();
      if (input.numbers && stable(input.numbers) !== stable(d.castNumbers))
        invalid();
      if (input.coinTosses && stable(input.coinTosses) !== stable(d.coinTosses))
        invalid();
      break;
    }
    case 'qimen-paipan': {
      if (
        !string(d.排局) ||
        !string(d.起局时间) ||
        d.盘式 !== input.panType ||
        size(d.门) < 8 ||
        size(d.星) < 8 ||
        !Array.isArray(record(d.值符值使).值使门宫)
      )
        invalid();
      break;
    }
    case 'meihua-paipan':
      if (
        d.method !== input.method ||
        !string(record(d.mainHexagram).name) ||
        !string(record(d.changedHexagram).name) ||
        !Number.isInteger(d.movingLine) ||
        Number(d.movingLine) < 1 ||
        Number(d.movingLine) > 6 ||
        !record(d.time).solar
      )
        invalid();
      break;
    case 'liuren-paipan': {
      const sky = Object.values(record(record(d.tianDiPan).tianPan));
      if (
        sky.length !== 12 ||
        new Set(sky).size !== 12 ||
        !sky.every(string) ||
        size(d.siKe) !== 4 ||
        ['chuChuan', 'zhongChuan', 'moChuan'].some(
          (k) => !Array.isArray(record(d.sanChuan)[k]),
        )
      )
        invalid();
      break;
    }
    case 'ziwei-paipan':
      if (
        !Array.isArray(d.palaces) ||
        d.palaces.length !== 12 ||
        d.solarDate !== input.solarDate ||
        !string(d.time)
      )
        invalid();
      break;
    case 'bazi-paipan': {
      const sections = Array.isArray(input.include)
        ? input.include
        : ['bazi', 'pattern', 'fortune'];
      if (
        !sections.length ||
        sections.some((k) => !Object.hasOwn(d, k) || !d[k])
      )
        invalid();
      if (
        sections.includes('bazi') &&
        ['year', 'month', 'day', 'hour'].some(
          (k) => !string(record(record(record(d.bazi).pillars)[k]).sixtyCycle),
        )
      )
        invalid();
      break;
    }
    default:
      invalid();
  }
}
export function chartReceipt(
  skill: string,
  input: Record<string, unknown>,
  data: unknown,
) {
  validate(skill, input, data);
  const output = formatOfficialPaipan(skill, data);
  if (
    !output.includes('\n') ||
    /\b(?:NaN|Infinity|undefined)\b/.test(
      output.replace(String(input.label ?? ''), ''),
    )
  )
    invalid();
  const receipt = {
    engine: chartEngine,
    digest: fingerprint([chartEngine, skill, input, data]),
  };
  return { output, receipt };
}
export function validStoredReceipt(entry: SkillContextEntryDto) {
  if (entry.receipt === undefined) return true; // historical boards never acquire an invented revision
  const receipt = entry.receipt;
  if (!receipt || typeof receipt.engine !== 'string' || !entry.chartInput)
    return false;
  return (
    receipt.digest ===
    fingerprint([
      receipt.engine,
      entry.skill,
      entry.chartInput,
      entry.artifactData,
    ])
  );
}

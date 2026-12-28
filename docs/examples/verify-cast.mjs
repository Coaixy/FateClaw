// node docs/examples/verify-cast.mjs [API origin]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const endpoint = new URL(
  '/api/paipan/preview',
  process.argv[2] ?? 'http://localhost:3000',
);
const skill = 'iching-paipan';
const datetime = '2026-12-23 10:30';
const numbers = [38, 72, 19];

function digestOf({ receipt, skill, chartInput, artifactData }) {
  const data = [receipt.engine, skill, chartInput, artifactData];
  const json = JSON.stringify(data, (_, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return value;
    const keys = Object.keys(value).sort();
    return Object.fromEntries(keys.map((key) => [key, value[key]]));
  });
  return createHash('sha256').update(json).digest('hex');
}

async function check(input, code, name, position) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ skill, input: { ...input, datetime } }),
    signal: AbortSignal.timeout(15_000),
  });
  const { skillContextEntry: entry, error } = await response.json();
  assert.equal(response.status, 200, error);
  assert.equal(entry.skill, skill);
  assert.equal(entry.chartInput.method, input.method);
  assert.equal(entry.chartInput.datetime, datetime);
  const { benGua, zhiGua, yaoString, dongYaoCount } = entry.artifactData;
  const changed = zhiGua.yaoList.toSorted((a, b) => a.position - b.position);
  assert.equal(yaoString, code);
  assert.equal(benGua.guaName, name);
  assert.equal(dongYaoCount, 1);
  assert.equal(
    benGua.yaoList.find((line) => line.isMoving)?.position,
    position,
  );
  assert.equal(zhiGua.guaName, '屯');
  assert.equal(changed.map((line) => line.yaoValue).join(''), '788878');
  assert.equal(entry.receipt.digest, digestOf(entry));
  console.log(input.method, code, name, position, zhiGua.guaName);
  return entry.receipt.digest;
}

const three = await check({ method: 'three', numbers }, '688878', '比', 1);
await check({ method: 'array', numbers }, '789878', '既济', 3);
const manual = await check(
  { method: 'manual', yao: '688878' },
  '688878',
  '比',
  1,
);
assert.notEqual(three, manual);

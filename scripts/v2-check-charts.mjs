// Run after pnpm build:api. Compares the seven deterministic engines in the
// main isolate and through two interleaved threads, without any DB or network.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { listPaipanRegistry } from '../apps/api/dist/modules/chat/paipan-registry.js';
import { formatOfficialPaipan } from '../apps/api/dist/modules/chat/paipan-formatters.js';
import { chartReceipt } from '../apps/api/dist/modules/chat/chart-receipt.js';
import { chartPool } from '../apps/api/dist/modules/chat/chart-pool.js';

process.env.TZ = 'Asia/Shanghai';
const dates = [
  '1990-05-15 10:30',
  '2024-02-29 00:00',
  '2000-02-29 23:59',
  '2026-02-04 04:00',
  '2026-02-04 05:00',
  '2025-07-25 12:00',
  '2025-08-22 23:50',
  '2025-08-23 00:10',
  '2024-12-13 09:31',
  '2026-12-23 10:30',
  '2001-09-12 00:01',
  '1988-03-01 23:30',
  '2024-02-10 12:11',
  '2019-04-05 11:59',
  '2021-06-21 11:21',
  '2022-01-01 00:00',
  '1997-12-31 23:59',
  '2014-11-06 07:45',
  '2015-08-09 02:30',
  '2017-09-17 09:10',
];
function args(chart, datetime, index) {
  const [solarDate, hm] = datetime.split(' ');
  const [hour, minute] = hm.split(':').map(Number);
  const time = { solarDate, hour, minute },
    gender = index % 2 ? '女' : '男';
  switch (chart) {
    case 'bazi-paipan':
    case 'ziwei-paipan':
      return {
        ...time,
        gender,
        ...(chart === 'ziwei-paipan' && index % 2
          ? { dayDivide: 'current' }
          : {}),
      };
    case 'liuren-paipan':
      return { ...time, method: 'time', timeMode: 'custom' };
    case 'meihua-paipan':
      return { method: 'time', datetime };
    case 'iching-paipan':
    case 'jingzhan-paipan':
      return index % 2
        ? { method: 'manual', yao: '688878', datetime }
        : { method: 'three', numbers: [38, 72, 19], datetime };
    case 'qimen-paipan':
      return { ...time, panType: index % 2 ? '转盘' : '鸣法' };
    default:
      throw new Error(chart);
  }
}
const charts = listPaipanRegistry();
assert.equal(charts.length, 7);
const pool = chartPool(2);
const results = new Map();
try {
  for (const [index, datetime] of dates.entries()) {
    const jobs = charts.map((chart) => ({
      chart,
      input: args(chart.dir, datetime, index),
    }));
    const begin = performance.now();
    const expected = await Promise.all(
      jobs.map(({ chart, input }) => chart.runner({ ...input })),
    );
    const received = await Promise.all(
      jobs.map(({ chart, input }) => pool.compute(chart.dir, { ...input })),
    );
    for (const [i, { chart }] of jobs.entries()) {
      // Compare the entire JSON artifact users can save and its public text.
      const toWire = (x) => JSON.parse(JSON.stringify(x));
      assert.deepEqual(
        toWire(received[i]),
        toWire(expected[i]),
        chart.dir + ' ' + datetime,
      );
      const normalized = { ...jobs[i].input };
      const verified = chartReceipt(chart.dir, normalized, received[i]);
      assert.deepEqual(
        verified,
        chartReceipt(chart.dir, normalized, expected[i]),
      );
      const rendered = formatOfficialPaipan(chart.dir, received[i]);
      assert.ok(rendered?.trim(), chart.dir);
      assert.equal(rendered, formatOfficialPaipan(chart.dir, expected[i]));
      if (chart.dir === 'iching-paipan') {
        assert.equal(received[i].benGua.guaName, '比');
        assert.equal(received[i].zhiGua.guaName, '屯');
      }
      if (chart.dir === 'qimen-paipan' && index === 8)
        assert.equal(received[i].排局, '阴四局上');
      if (chart.dir === 'qimen-paipan' && index === 9)
        assert.equal(received[i].排局, '阳七局中');
      results.set(chart.dir, (results.get(chart.dir) ?? 0) + 1);
    }
    console.log(
      index + 1,
      '/',
      dates.length,
      'groups matched in',
      Math.round(performance.now() - begin),
      'ms',
    );
  }
  console.log('Cross-isolate comparisons', Object.fromEntries(results));
} finally {
  await pool.close();
}

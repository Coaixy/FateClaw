// Offline only. Measure fresh Node processes with a warm filesystem, no API startup.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
const root = fileURLToPath(new URL('../../../', import.meta.url));
const pkgs = join(root, 'apps/agent-runtime/node_modules/@earendil-works');
const coding = realpathSync(join(pkgs, 'pi-coding-agent'));
const core = realpathSync(join(coding, '../pi-agent-core'));
const ai = realpathSync(join(pkgs, 'pi-ai'));
const entry = (dir) => pathToFileURL(join(dir, 'dist/index.js')).href;
const version = (dir) =>
  JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
console.log(
  process.version,
  process.platform,
  process.arch,
  [coding, core, ai].map(version),
);
const cwd = mkdtempSync(join(tmpdir(), 'lf-import-'));
try {
  const groups = {
    coding: [entry(coding), entry(ai)],
    core: [entry(core), entry(ai)],
    ai: [entry(ai)],
  };
  const results = { coding: [], core: [], ai: [] };
  const child = `const start=performance.now()
for(const name of JSON.parse(process.argv[1]))await import(name)
console.log(JSON.stringify({ms:performance.now()-start,MiB:process.memoryUsage().rss/1048576}))`;
  for (let i = 0; i < 10; i++) {
    const keys = Object.keys(groups);
    for (let j = 0; j < keys.length; j++) {
      const name = keys[(j + i) % keys.length];
      const result = execFileSync(
        process.execPath,
        ['--input-type=module', '--eval', child, JSON.stringify(groups[name])],
        {
          cwd,
          env: { PATH: process.env.PATH, HOME: cwd, NODE_ENV: 'test' },
          timeout: 25000,
          encoding: 'utf8',
        },
      );
      if (i !== 0)
        results[name].push(JSON.parse(result.trim().split('\n').at(-1)));
    }
  }
  for (const [name, items] of Object.entries(results)) {
    const med = (field) =>
      items
        .map((x) => x[field])
        .sort((a, b) => a - b)[4]
        .toFixed(1);
    console.log(
      name,
      'n',
      items.length,
      'import ms',
      med('ms'),
      'absolute RSS MiB',
      med('MiB'),
    );
  }
  const { runToolCall } = await import(entry(core));
  const { createModels } = await import(entry(ai));
  assert.equal(typeof createModels().streamSimple, 'function');
  let executions = 0;
  const tool = {
    name: 'probe',
    description: 'Test echo',
    label: 'Echo',
    parameters: {
      type: 'object',
      properties: { x: { type: 'string' } },
      required: ['x'],
    },
    executionMode: 'sequential',
    async execute(_id, { x }) {
      executions++;
      return { content: [{ type: 'text', text: x }], details: {} };
    },
  };
  const run = async (x, options = {}) => {
    const call = {
      type: 'toolCall',
      name: 'probe',
      id: 'call1',
      arguments: { x },
    };
    return runToolCall(call, {
      tools: [tool],
      context: { messages: [], tools: [tool] },
      assistantMessage: { role: 'assistant', content: [call] },
      ...options,
    });
  };
  assert.equal((await run('ok')).result.content[0].text, 'ok');
  assert.equal((await run({ invalid: true })).isError, true);
  assert.equal(
    (
      await run('stop', {
        beforeToolCall: async () => ({ block: true, reason: 'off' }),
      })
    ).isError,
    true,
  );
  assert.equal(
    (await run('cancel', { signal: AbortSignal.abort() })).isError,
    true,
  );
  assert.equal(executions, 1);
  console.log(
    'OK tool result, schema, hook refusal, pre-cancel. No model requests.',
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}

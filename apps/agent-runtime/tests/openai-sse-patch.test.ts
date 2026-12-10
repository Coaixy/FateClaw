import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { patchOpenAiSseDecoder } from '../../../scripts/apply-openai-sse-patch.mjs';

const temporaryDirectories: string[] = [];

function createOpenAiPackage(version = '7.59.0') {
  const packageDirectory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'fateclaw-openai-patch-'),
  );
  temporaryDirectories.push(packageDirectory);
  fs.mkdirSync(path.join(packageDirectory, 'core'));
  fs.writeFileSync(
    path.join(packageDirectory, 'package.json'),
    JSON.stringify({ name: 'openai', version }),
  );
  const decoder = [
    '        if (!line) {',
    "            // empty line and we didn't previously encounter any messages",
    '            if (!this.event && !this.data.length) {',
    '                return null;',
    '            }',
    '            const sse = {',
    '                event: this.event,',
    "                data: this.data.join('\\n'),",
    '                raw: this.chunks,',
    '            };',
  ].join('\n');
  fs.writeFileSync(path.join(packageDirectory, 'core/streaming.js'), decoder);
  fs.writeFileSync(path.join(packageDirectory, 'core/streaming.mjs'), decoder);
  return packageDirectory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('OpenAI SSE deployment patch', () => {
  it('patches the npm-installed decoder idempotently', () => {
    const packageDirectory = createOpenAiPackage();

    patchOpenAiSseDecoder(packageDirectory);
    const patched = fs.readFileSync(
      path.join(packageDirectory, 'core/streaming.mjs'),
      'utf8',
    );
    patchOpenAiSseDecoder(packageDirectory);

    expect(patched).toContain(
      'SSE dispatch ignores events without a data field',
    );
    expect(patched).toContain("const data = this.data.join('\\n');");
    expect(patched).toContain("if (data === '')");
    expect(
      fs.readFileSync(
        path.join(packageDirectory, 'core/streaming.mjs'),
        'utf8',
      ),
    ).toBe(patched);
  });

  it('refuses to modify an OpenAI package version that has not been checked', () => {
    const packageDirectory = createOpenAiPackage('7.60.0');
    const original = fs.readFileSync(
      path.join(packageDirectory, 'core/streaming.mjs'),
      'utf8',
    );

    expect(() => patchOpenAiSseDecoder(packageDirectory)).toThrow(
      'Expected openai@7.59.0, found openai@7.60.0',
    );
    expect(
      fs.readFileSync(
        path.join(packageDirectory, 'core/streaming.mjs'),
        'utf8',
      ),
    ).toBe(original);
  });
});

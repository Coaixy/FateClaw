import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const expectedVersion = '7.59.0';
const emptyEventBlock = `        if (!line) {
            // empty line and we didn't previously encounter any messages
            if (!this.event && !this.data.length) {
                return null;
            }
            const sse = {`;
const compatibleEmptyEventBlock = `        if (!line) {
            const data = this.data.join('\\n');
            // SSE dispatch ignores events without a data field or with an empty data buffer.
            if (data === '') {
                this.event = null;
                this.data = [];
                this.chunks = [];
                return null;
            }
            const sse = {`;
const patchMarker = 'SSE dispatch ignores events without a data field';
const decoderFiles = ['core/streaming.js', 'core/streaming.mjs'];

export function patchOpenAiSseDecoder(packageDirectory) {
  const packageJsonPath = path.join(packageDirectory, 'package.json');
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
  if (
    packageJson.name !== 'openai' ||
    packageJson.version !== expectedVersion
  ) {
    throw new Error(
      `Expected openai@${expectedVersion}, found ${packageJson.name}@${packageJson.version}`,
    );
  }

  const updatedFiles = decoderFiles.map((relativePath) => {
    const filePath = path.join(packageDirectory, relativePath);
    const original = fs.readFileSync(filePath, 'utf8');
    if (original.includes(patchMarker)) return { filePath, contents: original };

    const blockMatches = original.split(emptyEventBlock).length - 1;
    const dataMatches =
      original.split("data: this.data.join('\\n'),").length - 1;
    if (blockMatches !== 1 || dataMatches !== 1) {
      throw new Error(
        `Could not safely patch the OpenAI SSE decoder in ${relativePath}`,
      );
    }

    return {
      filePath,
      contents: original
        .replace(emptyEventBlock, compatibleEmptyEventBlock)
        .replace("data: this.data.join('\\n'),", 'data,'),
    };
  });

  for (const file of updatedFiles) {
    if (!file.contents.includes(patchMarker)) {
      throw new Error('OpenAI SSE compatibility patch did not apply');
    }
  }
  for (const file of updatedFiles) {
    fs.writeFileSync(file.filePath, file.contents);
  }
}

function patchInstalledOpenAiPackage() {
  const require = createRequire(import.meta.url);
  const packageDirectory = path.dirname(require.resolve('openai'));
  patchOpenAiSseDecoder(packageDirectory);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  patchInstalledOpenAiPackage();
}

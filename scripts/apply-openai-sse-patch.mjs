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
const multipleJsonMarker = 'const lines = sse.data.split';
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
    let contents = fs.readFileSync(filePath, 'utf8');
    if (!contents.includes(patchMarker)) {
      const blockMatches = contents.split(emptyEventBlock).length - 1;
      const dataMatches =
        contents.split("data: this.data.join('\\n'),").length - 1;
      if (blockMatches !== 1 || dataMatches !== 1) {
        throw new Error(
          `Could not safely patch the OpenAI SSE decoder in ${relativePath}`,
        );
      }

      contents = contents
        .replace(emptyEventBlock, compatibleEmptyEventBlock)
        .replace("data: this.data.join('\\n'),", 'data,');
    }

    if (!contents.includes(multipleJsonMarker)) {
      const parseBlockPattern =
        /^(?<indent>[ \t]*)let data;\n[\s\S]*?^\k<indent>if \(streamMode === 'legacy'\) \{\n(?<handler>[\s\S]*?)^\k<indent>yield synthesizeEventData \? \{ event: sse\.event, data \} : data;\n/gm;
      const matches = [...contents.matchAll(parseBlockPattern)];
      if (matches.length !== 1) {
        throw new Error(
          `Could not safely patch SSE JSON handling in ${relativePath}`,
        );
      }

      const match = matches[0];
      const indent = match.groups.indent;
      const legacyHandling = [
        `${indent}if (streamMode === 'legacy') {`,
        match.groups.handler.replace(/\n$/, ''),
        `${indent}yield synthesizeEventData ? { event: sse.event, data } : data;`,
      ].join('\n');
      const indentLine = (level, content) =>
        `${indent}${'    '.repeat(level)}${content}`;
      const indentedHandling = legacyHandling
        .split('\n')
        .map((line) => `    ${line}`);
      const replacementLines = [
        indentLine(0, 'let dataItems;'),
        indentLine(0, 'try {'),
        indentLine(1, 'dataItems = [JSON.parse(sse.data)];'),
        indentLine(0, '} catch {'),
        indentLine(1, "const lines = sse.data.split('\\n');"),
        indentLine(1, 'try {'),
        indentLine(2, 'dataItems = lines.map((line) => JSON.parse(line));'),
        indentLine(1, '} catch {'),
        indentLine(2, 'logger.error(`Could not parse message into JSON:`);'),
        indentLine(2, 'logger.error(`From chunk:`);'),
        indentLine(
          2,
          "throw new SyntaxError('Error reading response: malformed server-sent event JSON.');",
        ),
        indentLine(1, '}'),
        indentLine(1, 'if ('),
        indentLine(2, 'dataItems.length < 2 ||'),
        indentLine(2, 'dataItems.some('),
        indentLine(
          3,
          "(data) => !data || typeof data !== 'object' || Array.isArray(data),",
        ),
        indentLine(2, ')'),
        indentLine(1, ') {'),
        indentLine(2, 'logger.error(`Could not parse message into JSON:`);'),
        indentLine(2, 'logger.error(`From chunk:`);'),
        indentLine(
          2,
          "throw new SyntaxError('Error reading response: malformed server-sent event JSON.');",
        ),
        indentLine(1, '}'),
        indentLine(0, '}'),
        indentLine(0, 'for (const data of dataItems) {'),
        ...indentedHandling,
        indentLine(0, '}'),
      ];
      const replacement = `${replacementLines.join('\n')}\n`;
      contents =
        contents.slice(0, match.index) +
        replacement +
        contents.slice(match.index + match[0].length);
    }

    return { filePath, contents };
  });

  for (const file of updatedFiles) {
    if (
      !file.contents.includes(patchMarker) ||
      !file.contents.includes(multipleJsonMarker)
    ) {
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

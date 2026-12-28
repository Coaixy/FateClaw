import {
  readFileSync,
  existsSync,
  copyFileSync,
  mkdirSync,
  readdirSync,
} from 'node:fs';
import { dirname, resolve, relative, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const apps = {
  api: [
    'app/index.js',
    'app/executor.js',
    'modules/chat/chart-thread.js',
    'modules/chat/visualization-parser-worker.js',
  ],
  'agent-runtime': ['shared-turn.js', 'model-preflight.js'],
};
export function runtimeFiles(name) {
  const project = resolve(root, 'apps', name);
  const dist = join(project, 'dist');
  const aliases = JSON.parse(
    readFileSync(join(project, 'package.json'), 'utf8'),
  ).imports;
  const selected = new Set();
  function include(file) {
    const key = relative(dist, file);
    if (key.startsWith('..' + sep) || !existsSync(file))
      throw new Error('Missing runtime module: ' + key);
    if (selected.has(key)) return;
    if (
      (name === 'agent-runtime' || /^(?:legacy|runtime)\//.test(key)) &&
      /^(?:legacy\/|daemon\.js$|runtime\/(?:local-runner|ipc-worker|agent-scheduler|inbox-stall-sweeper)\.js$|pi-runtime\/(?:session|events|provider|compile-prompt)\.js$|(?:redis|ai-chat-stream|transcript-store)\.js$)/.test(
        key,
      )
    )
      throw new Error('Old execution dependency ' + key);
    if (
      /(?:legacy-archive-repository|pi-session-files|chat-session-continuation)\.js$/.test(
        key,
      )
    )
      throw new Error('Offline archive dependency ' + key);
    selected.add(key);
    const text = readFileSync(file, 'utf8');
    const source = ts.createSourceFile(
      key,
      text,
      ts.ScriptTarget.ESNext,
      true,
      ts.ScriptKind.JS,
    );
    function visit(node) {
      const spec =
        ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
          ? node.moduleSpecifier
          : ts.isCallExpression(node) &&
              node.expression.kind === ts.SyntaxKind.ImportKeyword
            ? node.arguments[0]
            : undefined;
      if (spec && ts.isStringLiteral(spec)) {
        const path = spec.text;
        if (path.startsWith('.')) include(resolve(dirname(file), path));
        if (path.startsWith('#')) {
          const prefix = Object.keys(aliases).find((x) =>
            path.startsWith(x.slice(0, -1)),
          );
          if (!prefix) throw new Error('Unknown alias ' + path);
          include(
            resolve(
              project,
              aliases[prefix].default.replace(
                '*',
                path.slice(prefix.length - 1),
              ),
            ),
          );
        }
        if (
          name === 'agent-runtime' &&
          ['pg', 'ioredis', 'redis'].includes(path)
        )
          throw new Error('Agent must use the turn host: ' + path);
        if (path === '@earendil-works/pi-coding-agent')
          throw new Error('Editor SDK on request path');
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  for (const entry of apps[name]) include(join(dist, entry));
  for (const file of readdirSync(dist, { recursive: true }))
    if (/\.(json|sql|md|wasm)$/.test(file)) selected.add(file);
  return [...selected];
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  for (const name of Object.keys(apps)) {
    const files = runtimeFiles(name);
    console.log(name, files.length, 'runtime files');
    const stage = process.argv[2];
    if (stage)
      for (const path of files) {
        const source = join(root, 'apps', name, 'dist', path);
        const target = resolve(stage, 'apps', name, 'dist', path);
        if (source === target)
          throw new Error('A separate staging directory is required');
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(source, target);
      }
  }
}

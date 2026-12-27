import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { format } from 'prettier';
import { parser } from 'typescript-eslint';

const baseRevision = process.argv[2];
if (!baseRevision) {
  console.error(
    'Usage: node scripts/check-published-migrations.mjs <base-revision>',
  );
  process.exit(2);
}

const root = fileURLToPath(new URL('..', import.meta.url));
const migrationsRoot = 'apps/api/src/infrastructure/migrations';
const versions = `${migrationsRoot}/versions`;
const baselines = `${migrationsRoot}/baselines`;

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}

async function cleanedMigration(filePath, source) {
  const { ast, visitorKeys } = parser.parseForESLint(source, {
    filePath,
    comment: true,
    loc: true,
  });
  const lines = source.split('\n');
  for (const { type, loc } of ast.comments) {
    const { start, end } = loc;
    if (
      lines[start.line - 1].slice(0, start.column).trim() ||
      lines[end.line - 1].slice(end.column).trim()
    )
      continue;
    lines.fill(type === 'Line' ? '' : null, start.line - 1, end.line);
  }
  function visit(node) {
    if (!node) return;
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'MemberExpression' &&
      node.callee.property.name === 'query' &&
      node.arguments[0]?.type === 'TemplateLiteral'
    ) {
      for (const { loc } of node.arguments[0].quasis) {
        for (let i = loc.start.line; i < loc.end.line - 1; i++) {
          if (/^\s*-- /.test(lines[i])) lines[i] = null;
        }
      }
    }
    for (const key of visitorKeys[node.type] ?? []) {
      const child = node[key];
      if (Array.isArray(child)) child.forEach(visit);
      else visit(child);
    }
  }
  visit(ast);
  return format(lines.filter((line) => line !== null).join('\n'), {
    parser: 'typescript',
    singleQuote: true,
  });
}

const base = git(
  'rev-parse',
  '--verify',
  '--end-of-options',
  `${baseRevision}^{commit}`,
).trim();
const changed = git(
  'diff',
  '--no-renames',
  '--raw',
  '--diff-filter=MDT',
  '-z',
  base,
  '--',
  versions,
  baselines,
).split('\0');

for (let i = 0; i < changed.length - 1; i += 2) {
  const metadata = changed[i];
  const filename = changed[i + 1];
  if (
    metadata.startsWith(':100644 100644 ') &&
    metadata.endsWith(' M') &&
    filename.startsWith(versions + '/') &&
    filename.endsWith('.ts') &&
    Number(basename(filename).split('-')[0]) <= 127
  ) {
    const before = git('show', base + ':' + filename);
    const after = readFileSync(join(root, filename), 'utf8');
    if ((await cleanedMigration(filename, before)) === after) continue;
  }
  console.error(filename);
  process.exitCode = 1;
}
if (process.exitCode)
  console.error(
    'Published migration or baseline changed. Add a new migration or baseline.',
  );

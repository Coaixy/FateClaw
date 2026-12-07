import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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

const base = git(
  'rev-parse',
  '--verify',
  '--end-of-options',
  `${baseRevision}^{commit}`,
).trim();
const changed = git(
  'diff',
  '--no-renames',
  '--name-only',
  '--diff-filter=MDT',
  '-z',
  base,
  '--',
  versions,
  baselines,
)
  .split('\0')
  .filter(Boolean);

if (changed.length) {
  console.error(
    'Published migration or baseline files changed. Add a new migration or baseline.',
  );
  for (const filename of changed) console.error(filename);
  process.exitCode = 1;
}

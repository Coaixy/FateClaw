import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const files = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  {
    cwd: repoRoot,
    encoding: 'utf8',
  },
)
  .split('\0')
  .filter((file) => file && existsSync(path.join(repoRoot, file)));

const repositoryPaths = new Set(files);
for (const file of files) {
  for (
    let directory = path.posix.dirname(file);
    directory !== '.';
    directory = path.posix.dirname(directory)
  ) {
    repositoryPaths.add(directory);
  }
}

const markdownFiles = files.filter((file) => /\.mdx?$/i.test(file));
const documentAnchors = new Map();
const links = [];

for (const file of markdownFiles) {
  const headings = new Set();
  const anchors = new Set();
  let fence;
  const lines = readFileSync(path.join(repoRoot, file), 'utf8').split(/\r?\n/);

  for (const [index, line] of lines.entries()) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (
        marker &&
        marker[1][0] === fence[0] &&
        marker[1].length >= fence.length &&
        !marker[2].trim()
      ) {
        fence = undefined;
      }
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }

    const heading = line.match(/^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/)?.[1];
    if (heading) {
      const base = heading
        .replace(/<[^>]*>/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
        .replace(/\s/g, '-');
      let slug = base;
      for (let suffix = 1; headings.has(slug); suffix += 1)
        slug = `${base}-${suffix}`;
      headings.add(slug);
      anchors.add(slug);
    }

    const prose = line.replace(/(`+).*?\1/g, '');
    for (const match of prose.matchAll(
      /<[a-z][\w-]*\s+[^>]*\b(?:id|name)=["']([^"']+)["'][^>]*>/gi,
    )) {
      anchors.add(match[1]);
    }
    const reference = prose.match(/^ {0,3}\[[^\]]+\]:\s*(?:<([^>]+)>|(\S+))/);
    if (reference)
      links.push({ file, line: index + 1, href: reference[1] ?? reference[2] });
    for (const match of prose.matchAll(
      /\]\(\s*(?:<([^>]+)>|([^\s()]+))(?:\s+["'][^"']*["'])?\s*\)/g,
    )) {
      links.push({ file, line: index + 1, href: match[1] ?? match[2] });
    }
  }

  documentAnchors.set(file, anchors);
}

let checked = 0;
for (const { file, line, href } of links) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(href)) continue;
  checked += 1;
  const [rawPath, rawFragment] = href.split('#', 2);
  try {
    const target = rawPath
      ? path.posix
          .join(
            path.posix.dirname(file),
            decodeURIComponent(rawPath.split('?')[0]),
          )
          .replace(/\/$/, '')
      : file;
    if (!repositoryPaths.has(target) && target !== '.') {
      throw new Error('repository path does not exist');
    }
    if (
      rawFragment &&
      documentAnchors.has(target) &&
      !documentAnchors.get(target).has(decodeURIComponent(rawFragment))
    ) {
      throw new Error('Markdown anchor does not exist');
    }
  } catch (error) {
    console.error(`${file}:${line}: ${href} — ${error.message}`);
    process.exitCode = 1;
  }
}

if (!process.exitCode) {
  console.log(
    `Checked ${checked} repository-relative Markdown links in ${markdownFiles.length} files.`,
  );
}

import { readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip, brotliCompress, constants } from 'node:zlib';

const encoders = [
  [
    'br',
    promisify(brotliCompress),
    {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: 9,
        [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
      },
    },
  ],
  ['gz', promisify(gzip), { level: 9 }],
];

// Sidecars only for hashed assets. An unversioned page must never pick up
// an old .br following a deployment. Static hosting with no negotiation
// still sees the original export.
export async function compressWebAssets(root) {
  const files = (await readdir(root, { recursive: true })).filter((f) =>
    /\.(?:css|js)$/.test(f),
  );
  let original = 0,
    br = 0,
    gz = 0;
  const worker = async () => {
    for (let name = files.pop(); name; name = files.pop()) {
      const path = join(root, name);
      const raw = await readFile(path);
      original += raw.length;
      for (const [suffix, compress, options] of encoders) {
        const body = raw.length >= 1024 ? await compress(raw, options) : raw;
        if (body.length < raw.length)
          await writeFile(path + '.' + suffix, body);
        else await rm(path + '.' + suffix, { force: true });
        if (suffix === 'br') br += Math.min(raw.length, body.length);
        else gz += Math.min(raw.length, body.length);
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return { original, br, gz };
}
if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  console.log(
    'Static assets (bytes)',
    await compressWebAssets(resolve('out/_next/static')),
  );
}

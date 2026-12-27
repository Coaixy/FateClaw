import { it, expect } from 'vitest';
import { mkdtemp, writeFile, mkdir, access, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { gunzipSync, brotliDecompressSync } from 'node:zlib';
import fastifyStatic from '@fastify/static';
import fastifyCompress from '@fastify/compress';
import Fastify from 'fastify';
import { compressWebAssets } from '../../../../../scripts/compress-web-assets.mjs';

it('negotiates Brotli, gzip and identity without double compression and removes stale variants', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lf-css-'));
  const app = Fastify();
  try {
    await mkdir(join(root, 'assets'));
    const css = '.menu { color: red; }\n'.repeat(2000);
    const target = join(root, 'assets/test.css');
    await writeFile(target, css);
    await writeFile(join(root, 'index.html'), css);
    const report = await compressWebAssets(root);
    expect(report.original).toBe(css.length);
    expect(report.br).toBeLessThan(report.original / 5);
    await expect(access(join(root, 'index.html.br'))).rejects.toThrow();
    await app.register(fastifyCompress, {
      global: true,
      encodings: ['br', 'gzip'],
    });
    await app.register(fastifyStatic, {
      root,
      preCompressed: true,
      wildcard: false,
    });
    for (const encoding of ['br', 'gzip', 'identity']) {
      const reply = await app.inject({
        url: '/assets/test.css',
        headers: { 'accept-encoding': encoding },
      });
      expect(reply.statusCode).toBe(200);
      expect(reply.headers['content-type']).toContain('text/css');
      expect(reply.headers['vary']).toMatch(/accept-encoding/i);
      const raw = reply.rawPayload;
      expect(
        (encoding === 'br'
          ? brotliDecompressSync(raw)
          : encoding === 'gzip'
            ? gunzipSync(raw)
            : raw
        ).toString(),
      ).toBe(css);
      expect(reply.headers['content-encoding']).toBe(
        encoding === 'identity' ? undefined : encoding,
      );
    }
    await writeFile(target, '.foo{}');
    await compressWebAssets(root);
    for (const suffix of ['gz', 'br'])
      await expect(access(target + '.' + suffix)).rejects.toThrow();
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});

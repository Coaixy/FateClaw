import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { NextConfig } from 'next';
import { createReleaseLicensePlugin } from '../../scripts/write-release-notices.mjs';

const isDev = process.env.NODE_ENV === 'development';
const webRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.dirname(path.dirname(webRoot));

function readRepoRootEnvValue(name: string): string | undefined {
  const valueFromProcess = process.env[name]?.trim();
  if (valueFromProcess) return valueFromProcess;

  const envPath = path.join(repoRoot, '.env');
  if (!fs.existsSync(envPath)) return undefined;

  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const separatorIndex = trimmed.indexOf('=');
    if (separatorIndex < 0) continue;

    const key = trimmed.slice(0, separatorIndex).trim();
    if (key !== name) continue;

    const rawValue = trimmed.slice(separatorIndex + 1).trim();
    return rawValue.replace(/^['"]|['"]$/g, '');
  }

  return undefined;
}

const nextConfig: NextConfig = {
  webpack(config, { isServer }) {
    if(isServer)config.resolve.alias={...config.resolve.alias,canvas:false};
    if (!isServer && !isDev) config.plugins.push(createReleaseLicensePlugin());
    return config;
  },
  turbopack: {
    root: repoRoot,
  },
  transpilePackages: ['@fateclaw/contracts', '@fateclaw/chat-ui'],
  ...(isDev
    ? {
        async rewrites() {
          return [
            {
              source: '/api/:path*',
              destination: 'http://localhost:3000/api/:path*',
            },
          ];
        },
      }
    : {
        output: 'export',
        distDir: 'out',
        trailingSlash: true,
      }),
  images: {
    unoptimized: true,
  },
  env: {
    NEXT_PUBLIC_OPEN_API_BASE_URL:
      readRepoRootEnvValue('PUBLIC_API_BASE_URL') ??
      readRepoRootEnvValue('PUBLIC_BASE_URL') ??
      '',
  },
  devIndicators: {
    position: 'bottom-right',
  },
};

export default nextConfig;

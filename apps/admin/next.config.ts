import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { NextConfig } from 'next';
import { createReleaseLicensePlugin } from '../../scripts/write-release-notices.mjs';

const isDev = process.env.NODE_ENV === 'development';
const adminRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.dirname(path.dirname(adminRoot));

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
};

export default nextConfig;

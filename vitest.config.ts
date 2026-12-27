import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));
const domTests = [
  'apps/admin/tests/admin-conversation.test.tsx',
  'apps/web/tests/app/history.test.tsx',
  'apps/web/tests/components/ai-chat/chart-preferences.test.ts',
  'apps/web/tests/components/ai-chat/{bookmark,letfate-*,mobile-layout}.test.tsx',
  'apps/web/tests/components/ai-chat/{pasted-board-sheet,question-card,reading,reverse-candidate}.test.tsx',
  'apps/web/tests/components/ai-chat/{share-scope,shared-chat-session-view,turn-*}.test.tsx',
  'apps/web/tests/components/charts/reading-boards.test.tsx',
  'apps/web/tests/components/chat/svg-visualization-runtime.test.ts',
  'apps/web/tests/components/issues/personal-navigation.test.tsx',
  'apps/web/tests/components/settings/*.test.tsx',
  'apps/web/tests/features/announcements/*.test.tsx',
];

export default defineConfig({
  plugins: [
    {
      name: 'workspace-next-app-alias',
      async resolveId(source, importer, options) {
        if (!source.startsWith('@/') || !importer) return null;

        const normalizedImporter = importer.split(path.sep).join('/');
        const appName = normalizedImporter.includes('/apps/web/')
          ? 'web'
          : normalizedImporter.includes('/apps/admin/')
            ? 'admin'
            : null;
        if (!appName) return null;

        const target = path.resolve(repoRoot, 'apps', appName, source.slice(2));
        return (
          (await this.resolve(target, importer, {
            ...options,
            skipSelf: true,
          })) ?? target
        );
      },
    },
  ],
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: [
            'apps/**/tests/**/*.{test,spec}.{ts,tsx,js,jsx,mjs,cjs}',
            'packages/**/tests/**/*.{test,spec}.{ts,tsx,js,jsx,mjs,cjs}',
            'tests/**/*.{test,spec}.{ts,tsx,js,jsx,mjs,cjs}',
          ],
          exclude: domTests,
        },
      },
      {
        extends: true,
        test: { name: 'dom', environment: 'jsdom', include: domTests },
      },
    ],
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '.pnpm-store/**',
      '.worktrees/**',
      'apps/agent-runtime/dist/**',
    ],
  },
});

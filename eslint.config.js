import { fileURLToPath } from 'node:url'

import globals from 'globals'
import pluginJs from '@eslint/js'
import next from '@next/eslint-plugin-next'
import { defineConfig, globalIgnores } from 'eslint/config'
import tseslint from 'typescript-eslint'
import noCatchAll from 'eslint-plugin-no-catch-all'
import reactHooks from 'eslint-plugin-react-hooks'

const crossDirectoryRelativeImport = '^(?:\\.\\./|\\./[^/]+/)'
const aliasWithFileExtension = '^#[^/]+/.+\\.(?:[cm]?[jt]s|[jt]sx)$'
const restrictedBackendImport = [
  crossDirectoryRelativeImport,
  aliasWithFileExtension,
].join('|')
const backendImportMessage = 'Use an extensionless package imports alias across directories.'

const frontendEnvironmentAccess =
  'MemberExpression[object.name="process"]:matches([property.name="env"][computed=false], [property.value="env"][computed=true])' +
  ':not(MemberExpression[computed=false]:matches([property.name="NODE_ENV"], [property.name=/^NEXT_PUBLIC_/]) > MemberExpression.object)'
const frontendSources = [
  'apps/{web,admin}/{app,components,features,lib,utils}/**/*.{js,mjs,jsx,ts,tsx}',
  'packages/chat-ui/src/**/*.{js,mjs,jsx,ts,tsx}',
]

export default defineConfig(
  globalIgnores(['**/dist/**', '**/.next/**', '**/out/**', '**/next-env.d.ts', 'groups/']),
  {
    files: ['apps/api/{src,tests}/**/*.{js,ts}'],
    extends: [pluginJs.configs.recommended, tseslint.configs.recommended],
    languageOptions: { globals: globals.node },
    plugins: { 'no-catch-all': noCatchAll },
    rules: {
      'preserve-caught-error': ['error', { requireCatchParameter: true }],
      'no-useless-assignment': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          args: 'all',
          argsIgnorePattern: '^_',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
      'no-catch-all/no-catch-all': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    files: ['apps/{api,agent-runtime}/src/**/*.{js,ts}'],
    languageOptions: { parser: tseslint.parser },
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [
          { regex: restrictedBackendImport, message: backendImportMessage },
        ],
      }],
      'no-restricted-syntax': [
        'error',
        {
          selector: `ImportExpression > Literal.source[value=/${restrictedBackendImport.replaceAll('/', '\\/')}/]`,
          message: backendImportMessage,
        },
      ],
    },
  },
  {
    files: ['apps/{web,admin}/**/*.{js,mjs,ts,tsx}'],
    extends: [next.configs['core-web-vitals']],
    languageOptions: { parser: tseslint.parser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: frontendSources,
    languageOptions: { parser: tseslint.parser, globals: globals.browser },
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: frontendEnvironmentAccess,
          message: 'Frontend code may read only NODE_ENV and explicit NEXT_PUBLIC_ variables.',
        },
      ],
    },
  },
  {
    files: frontendSources,
    ignores: ['apps/web/lib/http/client.ts', 'apps/admin/lib/admin-http.ts'],
    rules: {
      'no-restricted-globals': ['error', {
        globals: [
          {
            name: 'fetch',
            message: 'Use a domain API client backed by the app HTTP client.',
          },
        ],
        checkGlobalObject: true,
      }],
    },
  },
  {
    files: ['apps/web/**/*'],
    settings: { next: { rootDir: fileURLToPath(new URL('./apps/web/', import.meta.url)) } },
  },
  {
    files: ['apps/admin/**/*'],
    settings: { next: { rootDir: fileURLToPath(new URL('./apps/admin/', import.meta.url)) } },
  },
)

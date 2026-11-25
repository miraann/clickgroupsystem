import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTs from 'eslint-config-next/typescript'
import prettier from 'eslint-config-prettier/flat'
import unusedImports from 'eslint-plugin-unused-imports'

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // App code: no unused imports, and imports in a fixed order (node built-ins,
  // packages, @/…, relative, then type-only imports). Only for src/: in the
  // offline runtime and the Electron mains the order of top-level require()
  // calls can matter, so those are left alone. The `import` plugin comes
  // from eslint-config-next.
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'unused-imports': unusedImports },
    rules: {
      'unused-imports/no-unused-imports': 'error',
      'import/order': [
        'warn',
        {
          groups: ['builtin', 'external', 'internal', ['parent', 'sibling', 'index'], 'object', 'type'],
          pathGroups: [{ pattern: '@/**', group: 'internal' }],
          pathGroupsExcludedImportTypes: ['builtin'],
          'newlines-between': 'never',
          alphabetize: { order: 'asc', caseInsensitive: true },
        },
      ],
    },
  },
  // Formatting is Prettier's job (.prettierrc.json): turn off rules that
  // would fight it. Keep last.
  prettier,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    // Generated output (all gitignored): the offline edition's Next build, the
    // desktop apps' staged/packaged copies of it, Android build intermediates
    // and the downloaded PostgreSQL/PostgREST binaries.
    '.next-offline/**',
    'electron-app/dist/**',
    'electron-offline/stage/**',
    'electron-offline/dist*/**',
    'android/**/build/**',
    'android/app/src/main/assets/public/**',
    'offline/vendor/**',
    'offline/.data*/**',
    'dist-release/**',
  ]),
])

export default eslintConfig

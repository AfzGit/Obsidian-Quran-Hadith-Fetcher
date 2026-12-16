import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import obsidianmd from 'eslint-plugin-obsidianmd';

const tsconfigRootDir = dirname(fileURLToPath(import.meta.url));

// Plain array export with a standalone ignores object (not defineConfig/globalIgnores
// from 'eslint/config', which only exist in ESLint 9.22+): this loads on every
// ESLint 9.x/10 the plugin supports, including older bundled tooling.
export default [
  {
    ignores: [
      'node_modules',
      'dist-test',
      'release',
      'main.js',
      '.verify-artifacts',
      '.opencode',
      '.agents',
      'build.mjs',
      'versions.json',
      'package-lock.json',
      'src/tests',
    ],
  },
  ...obsidianmd.configs.recommended,
  {
    files: ['**/*.{ts,cts,mts,tsx}'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir,
      },
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    rules: {
      'no-restricted-globals': 'off',
    },
  },
];

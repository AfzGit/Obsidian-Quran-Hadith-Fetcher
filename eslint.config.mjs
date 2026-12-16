import { defineConfig, globalIgnores } from 'eslint/config';
import obsidianmd from 'eslint-plugin-obsidianmd';

export default defineConfig([
  globalIgnores([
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
    'obsidian-*.d.ts',
    'src/tests',
  ]),
  ...obsidianmd.configs.recommended,
  {
    files: ['**/*.{ts,cts,mts,tsx}'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    rules: {
      'no-restricted-globals': 'off',
    },
  },
]);

/**
 * Production build entry point.
 *
 * esbuild bundles `src/main.ts` into the single CommonJS `main.js` artifact that
 * Obsidian loads. `obsidian` and the CodeMirror packages are external because
 * those APIs are supplied by the host application at runtime; bundling them
 * would duplicate CodeMirror and break editor extensions.
 */
import { build } from 'esbuild';

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  external: ['obsidian', '@codemirror/view', '@codemirror/state'],
  format: 'cjs',
  target: 'es2022',
  outfile: 'main.js',
  sourcemap: false,
  legalComments: 'none',
  charset: 'utf8',
  minify: true,
});

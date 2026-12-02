/**
 * Production build entry point.
 *
 * esbuild bundles `src/main.ts` into the single CommonJS `main.js` artifact that
 * Obsidian loads. The `obsidian` package is external because those APIs are supplied
 * by the host application at runtime; bundling them would make the plugin larger
 * and would bind it to a development dependency instead of the host API.
 */
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';

/**
 * sql.js ships a Node branch that requires `node:fs` even in the inline WASM
 * build. Obsidian runs plugins in a renderer, so that branch is dead, but the
 * community-store scanner still flags the `fs` reference. Replace it at bundle
 * time with an inert branch; the inline WASM path remains unchanged.
 */
const stripSqlJsNodeFs = {
  name: 'strip-sqljs-node-fs',
  setup(build) {
    build.onLoad({ filter: /sql-wasm-inline\.js$/ }, async args => {
      const source = await readFile(args.path, 'utf8');
      return {
        contents: source
          .replace(
            'if(ca){var fs=require("node:fs");ya=a=>{a=za(a)?new URL(a):a;return fs.readFileSync(a)};',
            'if(false){var fs=null;ya=()=>{throw new Error("Filesystem access is unavailable.")};',
          )
          .replace(
            'if(ca){var a=require("node:crypto");return b=>(a.randomFillSync(b),0)}',
            'if(false){var a=null;return b=>0}',
          ),
        loader: 'js',
      };
    });
  },
};

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  external: ['obsidian', 'node:fs', 'node:crypto'],
  format: 'cjs',
  target: 'es2020',
  outfile: 'main.js',
  sourcemap: false,
  legalComments: 'none',
  plugins: [stripSqlJsNodeFs],
});

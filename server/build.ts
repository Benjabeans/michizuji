/**
 * Bundles the server into one file, server/dist/main.mjs, that runs with plain
 * `node main.mjs` and no node_modules: only Node's own modules stay outside it.
 *
 *   npm run build -w server
 */
import { rmSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'rolldown';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const nodeBuiltins = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`)]);
/** ws loads these native speed-ups when they are installed and carries on without them. */
const OPTIONAL = new Set(['bufferutil', 'utf-8-validate']);

rmSync(here('dist'), { recursive: true, force: true });
await build({
  input: here('src/main.ts'),
  platform: 'node',
  external: (id) => nodeBuiltins.has(id) || id.startsWith('node:') || OPTIONAL.has(id),
  logLevel: 'warn',
  output: {
    file: here('dist/main.mjs'),
    format: 'esm',
    codeSplitting: false,
    sourcemap: false,
    minify: false,
  },
});
console.log('Built server/dist/main.mjs');

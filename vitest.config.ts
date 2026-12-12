import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@shared': fileURLToPath(new URL('./shared/src', import.meta.url)) } },
  test: { include: ['shared/test/**/*.test.ts', 'server/test/**/*.test.ts', 'scripts/**/*.test.ts', 'web/src/**/*.test.ts'] },
});

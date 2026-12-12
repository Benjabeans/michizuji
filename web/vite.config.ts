import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const seedDir = fileURLToPath(new URL('../seed', import.meta.url));

function isLoopback(host: string): boolean {
  return host === 'localhost' || host === '::1' || host.startsWith('127.');
}

/**
 * Dev only: serves the repo's `seed/` folder (kept out of git and out of builds) at /seed/, so
 * the start screen can offer trips imported on this machine. `/seed/` lists them; only plain
 * `.json` names are served, no sub-paths.
 */
function seedDev(): Plugin {
  return {
    name: 'trip-seed-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/seed', (req, res, next) => {
        const name = decodeURIComponent((req.url ?? '').split('?')[0] ?? '').replace(/^\//, '');
        res.setHeader('Cache-Control', 'no-store');
        if (name === '') {
          const files = existsSync(seedDir) ? readdirSync(seedDir).filter((f) => /^[\w.-]+\.json$/.test(f)).sort() : [];
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          return res.end(JSON.stringify(files));
        }
        if (!/^[\w.-]+\.json$/.test(name)) return next();
        const file = path.join(seedDir, name);
        if (!existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          return res.end('No such seed file');
        }
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), seedDev()],
  resolve: {
    alias: { '@shared': fileURLToPath(new URL('../shared/src', import.meta.url)) },
  },
  server: {
    // HOST is the Tailscale address when the dev server should be reachable from the tailnet.
    host: process.env.HOST ?? '127.0.0.1',
    port: Number(process.env.PORT ?? 5173),
    strictPort: true,
    allowedHosts: ['.ts.net'],
    // The trip server (server/, `npm run dev:server`), with its live connection.
    proxy: {
      '/api': {
        target: process.env.API_URL ?? 'http://127.0.0.1:8787',
        ws: true,
        // The local-testing sign-in signs anyone in as anyone: only for this machine. Served
        // on the tailnet, the dev server keeps it to itself.
        bypass: (req) => (isLoopback(process.env.HOST ?? '127.0.0.1') || !req.url?.startsWith('/api/auth/dev') ? undefined : false),
      },
    },
  },
  // `vite preview` would otherwise borrow the proxy above. The browser tests say for themselves
  // where their trip server is (E2E_API), or have none.
  preview: { proxy: process.env.E2E_API ? { '/api': { target: process.env.E2E_API, ws: true } } : {} },
});

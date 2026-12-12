/**
 * Starts the trip planner's server.
 *
 *   node server/src/main.ts                  serve (settings from the environment; see config.ts)
 *   node server/src/main.ts backup <file>    copy the database to <file>, safe while it is served
 *
 * The built bundle, server/dist/main.mjs, takes the same arguments.
 */
import { existsSync } from 'node:fs';
import type { Server } from 'node:http';
import { resolve } from 'node:path';
import { createAdaptorServer } from '@hono/node-server';
import { createApp } from './app.ts';
import { ConfigError, loadConfig } from './config.ts';
import type { Config } from './config.ts';
import { backup, openDb } from './db.ts';

function settings(): Config {
  try {
    const { config, warnings } = loadConfig();
    for (const warning of warnings) console.warn(warning);
    return config;
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(`Can't start: ${e.message}`);
      process.exit(1);
    }
    throw e;
  }
}

function runBackup(config: Config, file: string | undefined): void {
  if (!file) {
    console.error('Usage: main backup <file>');
    process.exit(2);
  }
  if (config.dbPath === ':memory:' || !existsSync(config.dbPath)) {
    console.error(`There is no database at ${config.dbPath} to back up.`);
    process.exit(1);
  }
  const target = resolve(file);
  if (existsSync(target)) {
    console.error(`${target} already exists.`);
    process.exit(1);
  }
  const db = openDb(config.dbPath);
  try {
    backup(db, target);
  } finally {
    db.close();
  }
  console.log(`Backed up ${config.dbPath} to ${target}.`);
}

function serve(config: Config): void {
  const db = openDb(config.dbPath);
  const trip = createApp({ db, config });
  const server = createAdaptorServer({ fetch: trip.app.fetch }) as Server;
  server.on('upgrade', trip.upgrade);

  if (config.authDev) {
    console.warn(
      [
        '',
        '!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!',
        '!!  AUTH_DEV is on: anyone who can reach this server can sign in   !!',
        '!!  as anyone, by typing an email. For local testing only.         !!',
        '!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!',
        '',
      ].join('\n'),
    );
  }

  server.on('error', (e: NodeJS.ErrnoException) => {
    console.error(`Can't serve on ${config.host}:${config.port}: ${e.code ?? e.message}`);
    process.exit(1);
  });
  server.listen(config.port, config.host, () => {
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : config.port;
    console.log(`Trip planner server on http://${config.host.includes(':') ? `[${config.host}]` : config.host}:${port}`);
    console.log(`  public URL ${config.publicUrl}; database ${config.dbPath}; Google sign-in ${config.google ? 'on' : 'off'}`);
  });

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal}: stopping.`);
    // Live sockets are told the server is going away (1001); a moment is given for that to go out.
    trip.close();
    server.close();
    server.closeIdleConnections();
    setTimeout(() => {
      server.closeAllConnections();
      db.close();
      process.exit(0);
    }, 300);
  };
  process.once('SIGTERM', () => stop('SIGTERM'));
  process.once('SIGINT', () => stop('SIGINT'));
}

const [command, arg] = process.argv.slice(2);
const config = settings();
if (command === 'backup') runBackup(config, arg);
else if (command === undefined) serve(config);
else {
  console.error(`Unknown command "${command}". Usage: main [backup <file>]`);
  process.exit(2);
}

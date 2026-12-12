/**
 * Storage: one SQLite file (node:sqlite, no native modules). Each trip is kept whole as JSON in
 * `trips.state` and rewritten with every edit that is applied, in the same transaction as the
 * edit's row in `ops`, which is the trip's history.
 *
 * Times are milliseconds since 1970. Emails are kept lowercased.
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { SQLInputValue, StatementSync } from 'node:sqlite';

/** Each entry takes the database from version i to i + 1 (PRAGMA user_version). */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    google_sub TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    seen_at INTEGER NOT NULL
  );
  CREATE INDEX accounts_email ON accounts (email);

  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    seen_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_account ON sessions (account_id);

  CREATE TABLE logins (
    state TEXT PRIMARY KEY,
    verifier TEXT NOT NULL,
    nonce TEXT NOT NULL,
    return_to TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE trips (
    id TEXT PRIMARY KEY,
    state TEXT NOT NULL,
    rev INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    created_by TEXT REFERENCES accounts (id) ON DELETE SET NULL
  );

  CREATE TABLE members (
    trip_id TEXT NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
    added_at INTEGER NOT NULL,
    added_by TEXT REFERENCES accounts (id) ON DELETE SET NULL,
    PRIMARY KEY (trip_id, account_id)
  );
  CREATE INDEX members_account ON members (account_id);
  CREATE UNIQUE INDEX members_one_owner ON members (trip_id) WHERE role = 'owner';

  CREATE TABLE invites (
    id TEXT PRIMARY KEY,
    trip_id TEXT NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
    created_at INTEGER NOT NULL,
    created_by TEXT REFERENCES accounts (id) ON DELETE SET NULL,
    UNIQUE (trip_id, email)
  );
  CREATE INDEX invites_email ON invites (email);

  CREATE TABLE ops (
    trip_id TEXT NOT NULL REFERENCES trips (id) ON DELETE CASCADE,
    rev INTEGER NOT NULL,
    account_id TEXT REFERENCES accounts (id) ON DELETE SET NULL,
    at INTEGER NOT NULL,
    client TEXT NOT NULL,
    batch INTEGER NOT NULL,
    ops TEXT NOT NULL,
    PRIMARY KEY (trip_id, rev),
    -- A page's batch ids are only its own: another account sending the same pair is another batch.
    UNIQUE (trip_id, account_id, client, batch)
  );
  `,
];

/** Opens (creating when needed) the database at `path` and brings its tables up to date. */
export function openDb(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL');
  migrate(db);
  return db;
}

function migrate(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let version = row.user_version; version < MIGRATIONS.length; version++) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(MIGRATIONS[version]!);
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

/** A copy of the live database at `file`, safe while the server is running. */
export function backup(db: DatabaseSync, file: string): void {
  db.prepare('VACUUM INTO ?').run(file);
}

/** The database with its statements prepared once and kept. */
export class Store {
  private readonly statements = new Map<string, StatementSync>();
  readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  private statement(sql: string): StatementSync {
    let stmt = this.statements.get(sql);
    if (!stmt) {
      stmt = this.db.prepare(sql);
      this.statements.set(sql, stmt);
    }
    return stmt;
  }

  get<T>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.statement(sql).get(...params) as T | undefined;
  }

  all<T>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.statement(sql).all(...params) as T[];
  }

  /** Runs a change; answers how many rows it changed. */
  run(sql: string, ...params: SQLInputValue[]): number {
    return Number(this.statement(sql).run(...params).changes);
  }

  /** Runs `fn` in one transaction (or inside the one already open). */
  tx<T>(fn: () => T): T {
    if (this.db.isTransaction) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw e;
    }
  }
}

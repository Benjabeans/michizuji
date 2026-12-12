/**
 * The server's settings, read from the environment once at start. Nothing secret is ever
 * printed from here: only whether Google sign-in is on.
 */
import { isIP } from 'node:net';

export interface Config {
  port: number;
  host: string;
  /** A file path, or ':memory:'. */
  dbPath: string;
  /** Where people open the app, without a trailing slash: 'https://trip.example.com'. */
  publicUrl: string;
  /** `host[:port]` of publicUrl, as a Host header gives it. */
  publicHost: string;
  /** True when publicUrl is https: the session cookie is then Secure and `__Host-` named. */
  secure: boolean;
  /** Browser origins allowed to make changes and to open the live connection. */
  origins: ReadonlySet<string>;
  google: { clientId: string; clientSecret: string } | null;
  /** Sign in as anyone by typing an email. Local testing only; see loadConfig. */
  authDev: boolean;
}

export class ConfigError extends Error {}

const DEV_PUBLIC_URL = 'http://127.0.0.1:5173';
const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** True for an address only this machine can reach. */
export function isLoopback(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, '');
  if (bare === 'localhost' || bare === '::1') return true;
  return isIP(bare) === 4 && bare.startsWith('127.');
}

function originOf(value: string, what: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`${what} is not a URL`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ConfigError(`${what} must be http or https`);
  return url;
}

function flag(value: string | undefined): boolean {
  return value === '1' || value === 'true' || value === 'yes';
}

/** Reads the settings. Throws ConfigError when they don't make sense or would be unsafe. */
export function loadConfig(env: Record<string, string | undefined> = process.env): { config: Config; warnings: string[] } {
  const warnings: string[] = [];
  const port = Number(env.PORT ?? 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ConfigError('PORT must be a port number');
  const host = env.HOST || '127.0.0.1';
  const dbPath = env.DB_PATH || '.cache/dev.db';

  const publicUrl = originOf(env.PUBLIC_URL || DEV_PUBLIC_URL, 'PUBLIC_URL');
  if (publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash) throw new ConfigError('PUBLIC_URL must be an origin only, with no path');

  const origins = new Set([publicUrl.origin]);
  for (const raw of (env.ORIGINS ?? '').split(',')) {
    const value = raw.trim();
    if (value) origins.add(originOf(value, `ORIGINS entry "${value}"`).origin);
  }

  const clientId = env.GOOGLE_CLIENT_ID?.trim() ?? '';
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
  const google = clientId && clientSecret ? { clientId, clientSecret } : null;
  if (!google && (clientId || clientSecret)) warnings.push('Google sign-in is off: set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.');

  const authDev = flag(env.AUTH_DEV);
  if (authDev) {
    if (!isLoopback(host)) throw new ConfigError(`AUTH_DEV is only allowed when HOST is a loopback address (it is ${host}).`);
    if (publicUrl.protocol !== 'http:' || !LOCAL_NAMES.has(publicUrl.hostname)) {
      throw new ConfigError('AUTH_DEV is only allowed when PUBLIC_URL is http on localhost or 127.0.0.1.');
    }
  }

  return {
    config: {
      port,
      host,
      dbPath,
      publicUrl: publicUrl.origin,
      publicHost: publicUrl.host,
      secure: publicUrl.protocol === 'https:',
      origins,
      google,
      authDev,
    },
    warnings,
  };
}

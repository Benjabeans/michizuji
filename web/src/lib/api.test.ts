import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServer, smallTrip } from '../store/fakeBrowser.ts';
import type { Reply } from '../store/fakeBrowser.ts';
import { ApiError, api, googleSignInUrl } from './api.ts';

let server: FakeServer;

beforeEach(() => {
  server = new FakeServer();
  vi.stubGlobal('fetch', server.fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** What a call to the server failed with. */
async function failure(reply: Reply): Promise<ApiError> {
  server.on('GET /api/me', reply);
  try {
    await api.me();
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    return err as ApiError;
  }
  throw new Error('The call did not fail');
}

describe('what a call answers', () => {
  it('gives back the JSON of a good answer, with or without a charset', async () => {
    server.on('GET /api/me', { json: { account: null, signIn: { google: true, dev: false } } });
    expect(await api.me()).toEqual({ account: null, signIn: { google: true, dev: false } });
    server.on('GET /api/me', { json: { account: null, signIn: { google: false, dev: false } }, type: 'application/json' });
    expect((await api.me()).signIn.google).toBe(false);
    server.on('GET /api/trips', { status: 201, json: { trips: [] } });
    expect(await api.trips()).toEqual({ trips: [] });
  });

  it.each([
    [401, 'signed-out'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [409, 'conflict'],
    [400, 'invalid'],
    [413, 'invalid'],
    [422, 'invalid'],
    [429, 'error'],
    [500, 'error'],
    [502, 'offline'],
    [503, 'offline'],
    [504, 'offline'],
  ] as const)('names a %i answer %s, with the server’s own words', async (status, code) => {
    const err = await failure({ status, json: { error: 'x', message: 'The server’s own words.' } });
    expect(err).toMatchObject({ status, code, message: 'The server’s own words.', name: 'ApiError' });
  });

  it('says what the status was when the server gave no words', async () => {
    expect(await failure({ status: 409, json: { error: 'conflict' } })).toMatchObject({ code: 'conflict', message: 'The trip server said no (409).' });
    expect(await failure({ status: 400, json: ['not', 'an', 'object'] })).toMatchObject({ code: 'invalid', message: 'The trip server said no (400).' });
  });

  it.each([
    ['the page itself', { status: 200, text: '<!doctype html><div id="root"></div>' }],
    ['a 404 page', { status: 404, text: '<h1>Not Found</h1>' }],
    ['plain text', { status: 200, text: 'hello', type: 'text/plain' }],
    ['nothing said of what it is', { status: 200, text: '{}', type: '' }],
  ])('is unavailable when the answer is not JSON (%s): there is no trip server here', async (_case, reply) => {
    expect(await failure(reply)).toMatchObject({ code: 'unavailable', message: 'The trip server is not reachable from this address.' });
  });

  it('is offline when an error page comes from in front of the server', async () => {
    expect(await failure({ status: 502, text: '<html>Bad Gateway</html>' })).toMatchObject({ status: 502, code: 'offline' });
  });

  it('is offline when the network fails', async () => {
    expect(await failure('network-down')).toMatchObject({ status: 0, code: 'offline', message: 'No connection to the trip server.' });
  });

  it('is an error when what says it is JSON is not', async () => {
    expect(await failure({ status: 200, text: '{"account":', type: 'application/json' })).toMatchObject({ code: 'error', message: 'The trip server sent something unreadable.' });
  });
});

describe('the routes', () => {
  beforeEach(() => {
    server.on('GET /api/me', { json: {} });
  });

  it('asks without a body, with the cookie, never from the cache', async () => {
    await api.me();
    const { init } = server.calls[0]!;
    expect(init).toMatchObject({ method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' }, body: undefined });
  });

  it('sends JSON when there is a body', async () => {
    server.on('POST /api/auth/dev', { json: {} });
    await api.devSignIn('pat@example.test', 'Pat Lee');
    const { init, body } = server.calls[0]!;
    expect(init?.headers).toEqual({ Accept: 'application/json', 'Content-Type': 'application/json' });
    expect(body).toEqual({ email: 'pat@example.test', name: 'Pat Lee' });
  });

  it('goes to each route with the right method, escaping ids', async () => {
    const id = 'trip/1?x';
    const at = `/api/trips/${encodeURIComponent(id)}`;
    const state = smallTrip('tr-1');
    const routes = [
      `POST /api/auth/logout`,
      `GET /api/trips`,
      `POST /api/trips`,
      `GET ${at}`,
      `DELETE ${at}`,
      `GET ${at}/members`,
      `POST ${at}/invites`,
      `DELETE ${at}/invites/inv%2F2`,
      `PATCH ${at}/members/ac%201`,
      `DELETE ${at}/members/ac%201`,
    ];
    for (const route of routes) server.on(route, { json: {} });
    await api.signOut();
    await api.trips();
    await api.createTrip(state);
    await api.trip(id);
    await api.deleteTrip(id);
    await api.members(id);
    await api.invite(id, 'pat@example.test', 'viewer');
    await api.revokeInvite(id, 'inv/2');
    await api.setRole(id, 'ac 1', 'editor');
    await api.removeMember(id, 'ac 1');
    expect(server.calls.map((c) => `${c.method} ${c.path}`)).toEqual(routes);
    expect(server.calls.map((c) => c.body)).toEqual([undefined, undefined, { state }, undefined, undefined, undefined, { email: 'pat@example.test', role: 'viewer' }, undefined, { role: 'editor' }, undefined]);
  });

  it('sends Google sign-in back to where the person was', () => {
    expect(googleSignInUrl('/?trip=tr-1&view=map')).toBe('/api/auth/google?return=%2F%3Ftrip%3Dtr-1%26view%3Dmap');
  });
});

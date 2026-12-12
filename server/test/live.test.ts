import { mkdtempSync, rmSync } from 'node:fs';
import { connect as tcpConnect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CLOSE_NOT_FOUND, CLOSE_SIGNED_OUT } from '../../shared/src/index.ts';
import type { Op } from '../../shared/src/index.ts';
import { openDb } from '../src/db.ts';
import { call, connect, event, json, listen, makeServer, sampleTrip, signIn, tripWithTeam, until } from './helpers.ts';
import type { Harness, Socket } from './helpers.ts';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

/** A server on a real port, with a trip and its owner, editor and viewer. */
async function setup(options: Parameters<typeof makeServer>[0] = {}) {
  const h = makeServer(options);
  const team = await tripWithTeam(h);
  const net = await listen(h);
  stops.push(net.close);
  const open = (cookie: string | undefined, tripId = team.tripId) => connect(net.port, tripId, cookie);
  return { h, ...team, port: net.port, open };
}

async function stateOf(h: Harness, tripId: string, cookie: string) {
  return json(await call(h, 'GET', `/api/trips/${tripId}`, { cookie }));
}

const rename: Op = { t: 'event.patch', id: 'ev-picnic', patch: { title: 'Long lunch' } };

describe('connecting', () => {
  it('says hello with the trip, the role, who one is, who is on it and who has it open', async () => {
    const { h, owner, editor, viewer, tripId, open } = await setup();
    const o = open(owner.cookie);
    const hello = await o.next('hello');
    expect(hello).toEqual({
      type: 'hello',
      rev: 0,
      state: sampleTrip(),
      role: 'owner',
      you: owner.id,
      members: [
        { id: owner.id, name: 'Olive Owner', email: 'owner@example.test', role: 'owner' },
        { id: editor.id, name: 'Eddie Editor', email: 'editor@example.test', role: 'editor' },
        { id: viewer.id, name: 'Vera Viewer', email: 'viewer@example.test', role: 'viewer' },
      ],
      here: [owner.id],
    });
    const v = open(viewer.cookie);
    const seen = await v.next('hello');
    expect(seen.role).toBe('viewer');
    expect(seen.you).toBe(viewer.id);
    expect(seen.members.every((m) => m.email === undefined)).toBe(true);
    expect(seen.here).toEqual([owner.id, viewer.id].sort());
    expect(h.trip.live.count(tripId)).toBe(2);
  });

  it('closes with 4401 without a session, or with one that ended', async () => {
    const { h, owner, open } = await setup();
    expect((await open(undefined).closed).code).toBe(CLOSE_SIGNED_OUT);
    expect((await open('trip_session=made-up').closed).code).toBe(CLOSE_SIGNED_OUT);
    await call(h, 'POST', '/api/auth/logout', { cookie: owner.cookie });
    expect((await open(owner.cookie).closed).code).toBe(CLOSE_SIGNED_OUT);
  });

  it('closes with 4404 for someone not on the trip, and for no trip', async () => {
    const { stranger, owner, open } = await setup();
    const s = open(stranger.cookie);
    expect((await s.closed).code).toBe(CLOSE_NOT_FOUND);
    expect(s.messages).toEqual([]);
    expect((await open(owner.cookie, 'tr-none').closed).code).toBe(CLOSE_NOT_FOUND);
    expect((await open(owner.cookie, '').closed).code).toBe(CLOSE_NOT_FOUND);
  });

  it('refuses a socket from another origin before it opens', async () => {
    const { owner, tripId, port } = await setup();
    for (const origin of [null, 'https://evil.example']) {
      const s = connect(port, tripId, owner.cookie, origin);
      const status = await new Promise<number>((resolve) => s.ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0)));
      expect(status).toBe(403);
    }
  });

  it('answers ping with pong', async () => {
    const { owner, open } = await setup();
    const o = open(owner.cookie);
    await o.next('hello');
    o.send({ type: 'ping' });
    await o.next('pong');
  });

  it('closes on what is not part of the protocol', async () => {
    const { owner, open } = await setup();
    for (const message of ['not json', JSON.stringify({ type: 'shout' }), JSON.stringify([1]), JSON.stringify({ type: 'ops', ops: [rename] })]) {
      const o = open(owner.cookie);
      await o.next('hello');
      o.ws.send(message);
      expect((await o.closed).code, message).toBe(1008);
    }
  });

  it('tells everyone who has the trip open as people come and go', async () => {
    const { owner, editor, open } = await setup();
    const o = open(owner.cookie);
    await o.next('hello');
    const e = open(editor.cookie);
    await e.next('hello');
    expect((await o.next('here')).here).toEqual([owner.id, editor.id].sort());
    // A second page of someone already here changes nothing.
    const e2 = open(editor.cookie);
    await e2.next('hello');
    e2.ws.close();
    await e2.closed;
    e.ws.close();
    expect((await o.next('here')).here).toEqual([owner.id]);
    expect(o.messages.filter((m) => m.type === 'here')).toHaveLength(2);
  });
});

describe('edits', () => {
  it('applies an edit, stores it and sends it to everyone, the sender too', async () => {
    const { h, owner, editor, tripId, open } = await setup();
    const o = open(owner.cookie);
    const e = open(editor.cookie);
    await o.next('hello');
    await e.next('hello');
    e.send({ type: 'ops', client: 'page-e', batch: 1, ops: [rename] });
    const expected = { type: 'ops', rev: 1, ops: [rename], by: editor.id, client: 'page-e', batch: 1 };
    expect(await e.next('ops')).toEqual(expected);
    expect(await o.next('ops')).toEqual(expected);
    const got = await stateOf(h, tripId, owner.cookie);
    expect(got.rev).toBe(1);
    expect(got.state.events['ev-picnic'].title).toBe('Long lunch');
    expect(h.db.prepare('SELECT rev, account_id, client, batch, ops FROM ops').all()).toEqual([{ rev: 1, account_id: editor.id, client: 'page-e', batch: 1, ops: JSON.stringify([rename]) }]);
    expect((await json(await call(h, 'GET', '/api/trips', { cookie: owner.cookie }))).trips[0].updatedAt).toBe(h.clock.t);
  });

  it('applies a batch whole, in order', async () => {
    const { h, owner, tripId, open } = await setup();
    const o = open(owner.cookie);
    await o.next('hello');
    const ops: Op[] = [
      { t: 'place.put', place: { id: 'pl-cafe', name: 'Harbour cafe', nameLocal: '', lat: 38.71, lng: -9.41, address: '', url: '', notes: '', located: 'search' } },
      { t: 'event.put', event: event('ev-coffee', { title: '', placeId: 'pl-cafe', partId: 'morning', pos: 'e' }) },
    ];
    o.send({ type: 'ops', client: 'page-o', batch: 7, ops });
    expect((await o.next('ops')).rev).toBe(1);
    const { state } = await stateOf(h, tripId, owner.cookie);
    expect(state.events['ev-coffee'].placeId).toBe('pl-cafe');
  });

  it('refuses a viewer’s edit and changes nothing', async () => {
    const { h, owner, viewer, tripId, open } = await setup();
    const o = open(owner.cookie);
    const v = open(viewer.cookie);
    await o.next('hello');
    await v.next('hello');
    v.send({ type: 'ops', client: 'page-v', batch: 1, ops: [rename] });
    expect(await v.next('reject')).toMatchObject({ type: 'reject', client: 'page-v', batch: 1, reason: 'role' });
    const got = await stateOf(h, tripId, owner.cookie);
    expect(got.rev).toBe(0);
    expect(got.state).toEqual(sampleTrip());
    // Only the sender hears about it.
    o.send({ type: 'ping' });
    await o.next('pong');
    expect(o.messages.some((m) => m.type === 'reject' || m.type === 'ops')).toBe(false);
  });

  it('refuses an editor renaming the trip or moving its dates, but takes the currency', async () => {
    const { h, owner, editor, tripId, open } = await setup();
    const e = open(editor.cookie);
    await e.next('hello');
    const refused: Op[][] = [
      [{ t: 'trip.patch', patch: { name: 'Mine now' } }],
      [{ t: 'trip.patch', patch: { startDate: '2030-04-30' } }],
      [{ t: 'trip.patch', patch: { endDate: '2030-05-09', currency: 'USD' } }],
      [{ t: 'trip.patch', patch: { tz: 'Asia/Tokyo' } }],
      // One refused op refuses the batch.
      [rename, { t: 'trip.patch', patch: { name: 'Mine now' } }],
    ];
    for (const [k, ops] of refused.entries()) {
      e.send({ type: 'ops', client: 'page-e', batch: k, ops });
      expect(await e.next('reject')).toMatchObject({ batch: k, reason: 'role' });
    }
    e.send({ type: 'ops', client: 'page-e', batch: 10, ops: [{ t: 'trip.patch', patch: { currency: 'USD' } }] });
    expect((await e.next('ops')).rev).toBe(1);
    const { state } = await stateOf(h, tripId, owner.cookie);
    expect(state.trip).toMatchObject({ name: 'Coast walk', startDate: '2030-05-01', endDate: '2030-05-05', currency: 'USD', tz: 'Europe/Lisbon' });
    expect(state.events['ev-picnic'].title).toBe('Picnic');
  });

  it('lets the owner rename the trip', async () => {
    const { owner, open } = await setup();
    const o = open(owner.cookie);
    await o.next('hello');
    o.send({ type: 'ops', client: 'page-o', batch: 1, ops: [{ t: 'trip.patch', patch: { name: 'Coast and hills', endDate: '2030-05-06' } }] });
    expect((await o.next('ops')).rev).toBe(1);
  });

  it('refuses a malformed edit, or one that leaves the trip broken', async () => {
    const { h, owner, tripId, open } = await setup();
    const o = open(owner.cookie);
    await o.next('hello');
    const cases: [unknown, RegExp][] = [
      [[{ t: 'event.patch', id: 'ev-picnic', patch: { title: 7 } }], /title should be text/],
      [[{ t: 'event.patch', id: 'ev-picnic', patch: { owner: 'x' } }], /unknown field "owner"/],
      [[{ t: 'event.explode', id: 'ev-picnic' }], /not a known op/],
      ['ops', /should be a list/],
      [[], /empty/],
      [[{ t: 'event.put', event: event('ev-bad-date', { date: '2030-02-30' }) }], /not a real date/],
      [[{ t: 'stay.put', stay: { id: 'stay-x', name: 'x', placeId: null, checkIn: '2030-13-01', nights: 1, cost: null, url: '', notes: '' } }], /not a real date/],
    ];
    for (const [k, [ops, message]] of cases.entries()) {
      o.send({ type: 'ops', client: 'page-o', batch: k, ops });
      const reject = await o.next('reject');
      expect(reject).toMatchObject({ batch: k, reason: 'invalid' });
      expect(reject.message).toMatch(message);
    }
    expect((await stateOf(h, tripId, owner.cookie)).rev).toBe(0);
  });

  it('applies a batch once: sent again, it is only acknowledged', async () => {
    const { h, owner, editor, tripId, open } = await setup();
    const o = open(owner.cookie);
    await o.next('hello');
    o.send({ type: 'ops', client: 'page-o', batch: 3, ops: [rename] });
    expect((await o.next('ops')).rev).toBe(1);
    // Sent again from a new page load, after an edit by someone else.
    const e = open(editor.cookie);
    await e.next('hello');
    e.send({ type: 'ops', client: 'page-e', batch: 1, ops: [{ t: 'event.patch', id: 'ev-picnic', patch: { title: 'Snack' } }] });
    await e.next('ops');
    const again = open(owner.cookie);
    await again.next('hello');
    again.send({ type: 'ops', client: 'page-o', batch: 3, ops: [rename] });
    expect(await again.next('ack')).toEqual({ type: 'ack', client: 'page-o', batch: 3 });
    const got = await stateOf(h, tripId, owner.cookie);
    expect(got.rev).toBe(2);
    expect(got.state.events['ev-picnic'].title).toBe('Snack');
    expect(h.db.prepare('SELECT count(*) AS n FROM ops').get()).toEqual({ n: 2 });
  });

  it('acknowledges an edit that changes nothing, without storing it', async () => {
    const { h, owner, tripId, open } = await setup();
    const o = open(owner.cookie);
    await o.next('hello');
    o.send({ type: 'ops', client: 'page-o', batch: 1, ops: [{ t: 'event.delete', id: 'ev-long-gone' }] });
    expect(await o.next('ack')).toEqual({ type: 'ack', client: 'page-o', batch: 1 });
    expect((await stateOf(h, tripId, owner.cookie)).rev).toBe(0);
    expect(h.db.prepare('SELECT count(*) AS n FROM ops').get()).toEqual({ n: 0 });
  });

  it('refuses an edit that would make the trip too large', async () => {
    const { h, owner, tripId, open } = await setup();
    const o = open(owner.cookie);
    await o.next('hello');
    const ops: Op[] = Array.from({ length: 101 }, (_, i) => ({ t: 'event.put', event: event(`ev-long-${i}`, { notes: 'x'.repeat(20_000) }) }));
    o.send({ type: 'ops', client: 'page-o', batch: 1, ops });
    expect(await o.next('reject')).toMatchObject({ batch: 1, reason: 'too-big' });
    expect((await stateOf(h, tripId, owner.cookie)).rev).toBe(0);
  });

  it('refuses edits sent faster than it takes them', async () => {
    const { h, owner, open } = await setup();
    const o = open(owner.cookie);
    await o.next('hello');
    // A burst of 120 goes through; the test clock stands still, so the allowance is never topped up.
    for (let k = 0; k < 121; k++) o.send({ type: 'ops', client: 'page-o', batch: k, ops: [{ t: 'event.patch', id: 'ev-picnic', patch: { title: `Lunch ${k}` } }] });
    expect(await o.next('reject')).toMatchObject({ batch: 120, reason: 'busy' });
    expect(o.messages.filter((m) => m.type === 'ops')).toHaveLength(120);
    // A second later there is room for 30 more.
    h.clock.advance(1000);
    for (let k = 121; k < 152; k++) o.send({ type: 'ops', client: 'page-o', batch: k, ops: [{ t: 'event.patch', id: 'ev-picnic', patch: { title: `Lunch ${k}` } }] });
    expect(await o.next('reject')).toMatchObject({ batch: 151, reason: 'busy' });
    expect(o.messages.filter((m) => m.type === 'ops')).toHaveLength(150);
  });
});

describe('membership changes reach open pages', () => {
  it('applies a role change made over HTTP to the open socket at once', async () => {
    const { h, owner, editor, tripId, open } = await setup();
    const o = open(owner.cookie);
    const e = open(editor.cookie);
    await o.next('hello');
    await e.next('hello');
    const res = await call(h, 'PATCH', `/api/trips/${tripId}/members/${editor.id}`, { cookie: owner.cookie, body: { role: 'viewer' } });
    expect(res.status).toBe(200);
    expect(await e.next('role')).toEqual({ type: 'role', role: 'viewer' });
    const theirs = await e.next('members');
    expect(theirs.members.find((m) => m.id === editor.id)).toEqual({ id: editor.id, name: 'Eddie Editor', role: 'viewer' });
    const ours = await o.next('members');
    expect(ours.members.find((m) => m.id === editor.id)).toEqual({ id: editor.id, name: 'Eddie Editor', email: 'editor@example.test', role: 'viewer' });
    e.send({ type: 'ops', client: 'page-e', batch: 1, ops: [rename] });
    expect(await e.next('reject')).toMatchObject({ reason: 'role' });
    // And back again.
    await call(h, 'PATCH', `/api/trips/${tripId}/members/${editor.id}`, { cookie: owner.cookie, body: { role: 'editor' } });
    expect(await e.next('role')).toEqual({ type: 'role', role: 'editor' });
    e.send({ type: 'ops', client: 'page-e', batch: 2, ops: [rename] });
    expect((await e.next('ops')).batch).toBe(2);
  });

  it('tells someone removed, closes their page, and tells the rest', async () => {
    const { h, owner, editor, tripId, open } = await setup();
    const o = open(owner.cookie);
    const e = open(editor.cookie);
    await o.next('hello');
    await e.next('hello');
    await o.next('here');
    await call(h, 'DELETE', `/api/trips/${tripId}/members/${editor.id}`, { cookie: owner.cookie });
    expect(await e.next('gone')).toEqual({ type: 'gone', reason: 'removed' });
    expect((await e.closed).code).toBe(CLOSE_NOT_FOUND);
    expect((await o.next('members')).members.map((m) => m.id)).not.toContain(editor.id);
    expect((await o.next('here')).here).toEqual([owner.id]);
    // Coming back is refused.
    expect((await open(editor.cookie).closed).code).toBe(CLOSE_NOT_FOUND);
  });

  it('tells everyone when the trip is deleted, and closes every page', async () => {
    const { h, owner, editor, tripId, open } = await setup();
    const o = open(owner.cookie);
    const e = open(editor.cookie);
    await o.next('hello');
    await e.next('hello');
    await call(h, 'DELETE', `/api/trips/${tripId}`, { cookie: owner.cookie });
    for (const s of [o, e]) {
      expect(await s.next('gone')).toEqual({ type: 'gone', reason: 'deleted' });
      expect((await s.closed).code).toBe(CLOSE_NOT_FOUND);
      // The last word, with nothing about the others leaving after it.
      expect(s.messages.at(-1)).toEqual({ type: 'gone', reason: 'deleted' });
    }
    expect(h.trip.live.count()).toBe(0);
  });

  it('tells the open pages when an invite is claimed or someone is added', async () => {
    const { h, owner, open, tripId } = await setup();
    const o = open(owner.cookie);
    await o.next('hello');
    await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email: 'newcomer@example.test', role: 'viewer' } });
    const newcomer = await signIn(h, 'newcomer@example.test', 'Nia New');
    const { members } = await o.next('members');
    expect(members.find((m) => m.id === newcomer.id)).toEqual({ id: newcomer.id, name: 'Nia New', email: 'newcomer@example.test', role: 'viewer' });
    const kim = await signIn(h, 'kim@example.test', 'Kim');
    await call(h, 'POST', `/api/trips/${tripId}/invites`, { cookie: owner.cookie, body: { email: 'kim@example.test', role: 'editor' } });
    expect((await o.next('members')).members.map((m) => m.id)).toContain(kim.id);
  });

  it('closes the pages of a session that signs out, with 4401', async () => {
    const { h, owner, editor, open } = await setup();
    const o = open(owner.cookie);
    const e = open(editor.cookie);
    await o.next('hello');
    await e.next('hello');
    await o.next('here');
    await call(h, 'POST', '/api/auth/logout', { cookie: editor.cookie });
    expect((await e.closed).code).toBe(CLOSE_SIGNED_OUT);
    expect((await o.next('here')).here).toEqual([owner.id]);
  });
});

describe('keeping connections healthy', () => {
  it('drops a socket that stops answering pings', async () => {
    const { h, owner, editor, tripId, open } = await setup({ limits: { heartbeatMs: 40 } });
    const o = open(owner.cookie);
    const e = open(editor.cookie);
    await o.next('hello');
    await e.next('hello');
    await o.next('here');
    // The editor's page stops reading: no pongs.
    (e.ws as unknown as { _socket: { pause(): void } })._socket.pause();
    await until(() => h.trip.live.count(tripId) === 1, 3000);
    expect((await o.next('here')).here).toEqual([owner.id]);
  });

  it('closes a socket whose session ran out', async () => {
    const { h, owner, open } = await setup({ limits: { heartbeatMs: 40 } });
    const o = open(owner.cookie);
    await o.next('hello');
    h.clock.advance(91 * 86_400_000);
    expect((await o.closed).code).toBe(CLOSE_SIGNED_OUT);
  });
});

describe('what one account may do', () => {
  it('answers a malformed request target with 400 and keeps running', async () => {
    const { h, owner, port, open } = await setup();
    for (const target of ['//', '///', '//[', '//api%2F/live']) {
      const reply = await new Promise<string>((resolve) => {
        const socket = tcpConnect(port, '127.0.0.1', () => {
          socket.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nOrigin: http://127.0.0.1:5173\r\n\r\n`);
        });
        let text = '';
        socket.on('data', (chunk) => (text += String(chunk)));
        socket.on('close', () => resolve(text));
        socket.on('error', () => resolve(text));
      });
      expect(reply, target).toMatch(/^HTTP\/1\.1 (400|404)/);
    }
    expect((await call(h, 'GET', '/api/health')).status).toBe(200);
    const o = open(owner.cookie);
    await o.next('hello');
  });

  it('keeps one page’s batch ids its own: another account sending them spoils nothing', async () => {
    const { h, owner, editor, tripId, open } = await setup();
    const o = open(owner.cookie);
    const e = open(editor.cookie);
    await o.next('hello');
    await e.next('hello');
    o.send({ type: 'ops', client: 'page-o', batch: 1, ops: [rename] });
    const seen = await e.next('ops');
    // The editor saw the owner's page id and batch number, and sends the next ones first.
    for (let k = 1; k <= 3; k++) e.send({ type: 'ops', client: seen.client, batch: seen.batch + k, ops: [{ t: 'event.patch', id: 'ev-lighthouse', patch: { title: `Spoof ${k}` } }] });
    for (let k = 0; k < 4; k++) await o.next('ops');
    // The owner's own batch 2 is applied, not taken for one already done.
    o.send({ type: 'ops', client: 'page-o', batch: 2, ops: [{ t: 'trip.patch', patch: { name: 'Coast and cliffs' } }] });
    expect(await o.next('ops')).toMatchObject({ by: owner.id, client: 'page-o', batch: 2 });
    expect((await stateOf(h, tripId, owner.cookie)).state.trip.name).toBe('Coast and cliffs');
  });

  it('closes the sockets of an account that sends more bytes than it may', async () => {
    const { owner, open } = await setup({ limits: { byteBurst: 20_000, bytesPerSecond: 1 } });
    const o = open(owner.cookie);
    await o.next('hello');
    const other = open(owner.cookie);
    await other.next('hello');
    o.send({ type: 'ping', pad: 'x'.repeat(15_000) });
    await o.next('pong');
    // The allowance is the account's: a second socket doesn't get one of its own.
    other.send({ type: 'ping', pad: 'x'.repeat(15_000) });
    expect((await other.closed).code).toBe(1013);
  });

  it('limits how many sockets one account has open', async () => {
    const { owner, editor, open } = await setup({ limits: { socketsPerAccount: 2 } });
    const a = open(owner.cookie);
    const b = open(owner.cookie);
    await a.next('hello');
    await b.next('hello');
    expect((await open(owner.cookie).closed).code).toBe(1013);
    // Others are not affected, and closing one makes room.
    await open(editor.cookie).next('hello');
    a.ws.close();
    await a.closed;
    const c = open(owner.cookie);
    await c.next('hello');
  });

  it('lets a trip’s oldest stored edits go when its history grows past its size', async () => {
    const { h, owner, open } = await setup({ limits: { historyBytes: 1000, keepHistoryBytes: 500 } });
    const o = open(owner.cookie);
    await o.next('hello');
    for (let k = 1; k <= 20; k++) {
      o.send({ type: 'ops', client: 'page-o', batch: k, ops: [{ t: 'event.patch', id: 'ev-picnic', patch: { title: `Lunch number ${k}` } }] });
      await o.next('ops');
    }
    const rows = h.db.prepare('SELECT rev, length(ops) AS size FROM ops ORDER BY rev').all() as { rev: number; size: number }[];
    expect(rows.length).toBeLessThan(20);
    expect(rows.at(-1)!.rev).toBe(20);
    expect(rows.reduce((n, r) => n + r.size, 0)).toBeLessThanOrEqual(1000);
    // The newest are still known.
    o.send({ type: 'ops', client: 'page-o', batch: 20, ops: [{ t: 'event.patch', id: 'ev-picnic', patch: { title: 'Lunch number 20' } }] });
    expect(await o.next('ack')).toEqual({ type: 'ack', client: 'page-o', batch: 20 });
  });
});

describe('restarts', () => {
  it('keeps trips, edits and sessions across a restart with the same database file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trip-server-'));
    const file = join(dir, 'trips.db');

    const first = makeServer({ db: openDb(file) });
    const team = await tripWithTeam(first);
    const net = await listen(first);
    const e = connect(net.port, team.tripId, team.editor.cookie);
    await e.next('hello');
    e.send({ type: 'ops', client: 'page-e', batch: 1, ops: [rename] });
    await e.next('ops');
    await net.close();
    first.db.close();

    const second = makeServer({ db: openDb(file), clock: first.clock });
    const again = await listen(second);
    stops.push(async () => {
      await again.close();
      second.db.close();
      rmSync(dir, { recursive: true, force: true });
    });
    const got = await stateOf(second, team.tripId, team.owner.cookie);
    expect(got.rev).toBe(1);
    expect(got.state.events['ev-picnic'].title).toBe('Long lunch');
    const o: Socket = connect(again.port, team.tripId, team.owner.cookie);
    const hello = await o.next('hello');
    expect(hello.rev).toBe(1);
    expect(hello.state.events['ev-picnic']?.title).toBe('Long lunch');
    // The batch already applied before the restart is still known.
    const e2 = connect(again.port, team.tripId, team.editor.cookie);
    await e2.next('hello');
    e2.send({ type: 'ops', client: 'page-e', batch: 1, ops: [rename] });
    expect(await e2.next('ack')).toEqual({ type: 'ack', client: 'page-e', batch: 1 });
    e2.send({ type: 'ops', client: 'page-e', batch: 2, ops: [{ t: 'event.delete', id: 'ev-lighthouse' }] });
    expect((await o.next('ops')).rev).toBe(2);
  });
});

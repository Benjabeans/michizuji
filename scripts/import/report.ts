/** Writes the import report: how each place was searched, what was accepted, and why. */
import { writeFileSync } from 'node:fs';
import type { Place, TripState } from '../../shared/src/types.ts';
import type { UpgradeNote } from '../../shared/src/upgrade.ts';
import type { Provider } from './geocode.ts';
import { distanceKm, fmtKm } from './match.ts';
import type { Candidate, Choice, Outcome, PlaceSpec } from './match.ts';

export interface PlaceRecord {
  place: Place;
  spec: PlaceSpec;
  outcomes: Outcome[];
  choice: Choice;
  searched: boolean;
}

export interface GridRecord {
  ref: string;
  date: string;
  column: 'Primary' | 'Secondary';
  text: string;
  eventId: string;
  title: string;
  time: string;
  backupOf: string;
  note: string;
}

export interface NoteRecord {
  ref: string;
  date: string;
  line: string;
  outcome: string;
}

export interface ReportInput {
  state: TripState;
  places: PlaceRecord[];
  grid: GridRecord[];
  notes: NoteRecord[];
  candidates: string[];
  /** What turning the sheet's rides into transport between stops did. */
  transport: UpgradeNote[];
  /** The blocks whose title in the sheet was more than their place's name. */
  named: UpgradeNote[];
  judgmentCalls: string[];
  /** Hand-written remarks on the search results. */
  reviewNotes: string[];
  /** How a result is accepted, in words, with this sheet's areas. */
  acceptance: string;
  requests: Record<Provider, number>;
  cacheHits: Record<Provider, number>;
}

function cell(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\n+/g, ' / ');
}

function table(head: string[], rows: string[][]): string {
  return [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');
}

function pct(n: number, d: number): string {
  return d ? `${Math.round((n / d) * 100)}%` : '–';
}

function verdict(o: Outcome | undefined): string {
  if (!o || o.queries === 0) return '–';
  if (o.accepted && o.best) return `yes: “${o.best.hit.name}”, ${fmtKm(o.best.distKm)}`;
  if (o.best) return `no: ${o.reason}`;
  return `no: ${o.reason}`;
}

const SHEET_KINDS = new Set(['name', 'local', 'name+city', 'local+city']);

/** Accepted using only queries made from the place's own name (no hand-written query). */
function acceptedOnOwnWording(o: Outcome | undefined): boolean {
  return !!o?.accepted && !!o.best && SHEET_KINDS.has(o.best.queryKind);
}

export function writeReport(path: string, input: ReportInput): void {
  const { state, places } = input;
  const out: string[] = [];
  const evs = Object.values(state.events);
  const mains = evs.filter((e) => !e.backupOf);
  const nights = Object.values(state.stays).reduce((n, s) => n + s.nights, 0);
  const searched = places.filter((p) => p.searched);
  const located = places.filter((p) => p.place.located !== 'none');

  out.push('# Sheet import report', '');
  out.push('Made by `node scripts/import-sheet.ts` from Sheet1 of the trip spreadsheet. Output: `seed/japan-2026.json`.', '');

  out.push('## Counts', '');
  out.push(
    table(
      ['What', 'Count'],
      [
        ['Days', String(Object.keys(state.days).length)],
        ['Stays', `${Object.keys(state.stays).length} over ${nights} nights`],
        ['Events', String(evs.length)],
        ['– fixed time', String(mains.filter((e) => e.start !== null).length)],
        ['– part of the day, no time', String(mains.filter((e) => e.start === null && e.partId).length)],
        ['– open', String(mains.filter((e) => e.start === null && !e.partId).length)],
        ['– backups', String(evs.length - mains.length)],
        ['Grid cells read', `${input.grid.length} (${input.grid.filter((g) => g.backupOf).length} as backups)`],
        ['Places', String(places.length)],
        ['– located', String(located.length)],
        ['– unlocated', String(places.length - located.length)],
        ['Candidates (no event or stay)', String(input.candidates.length)],
      ],
    ),
    '',
  );

  // --- Provider test ------------------------------------------------------------------------
  out.push('## Search providers', '');
  const of = (r: PlaceRecord, p: Provider): Outcome | undefined => r.outcomes.find((o) => o.provider === p);
  const rows: string[][] = [];
  for (const p of ['photon', 'nominatim'] as Provider[]) {
    const tried = searched.filter((r) => (of(r, p)?.queries ?? 0) > 0);
    const acc = tried.filter((r) => of(r, p)?.accepted);
    const own = tried.filter((r) => acceptedOnOwnWording(of(r, p)));
    rows.push([p, String(tried.length), String(acc.length), pct(acc.length, tried.length), `${own.length} (${pct(own.length, tried.length)})`]);
  }
  const gsiTried = searched.filter((r) => (of(r, 'gsi')?.queries ?? 0) > 0);
  const gsiAcc = gsiTried.filter((r) => of(r, 'gsi')?.accepted);
  rows.push(['gsi (addresses only)', String(gsiTried.length), String(gsiAcc.length), pct(gsiAcc.length, gsiTried.length), '–']);
  const anyOwn = searched.filter((r) => r.outcomes.some((o) => acceptedOnOwnWording(o) || (o.provider === 'gsi' && o.accepted)));
  rows.push([
    'combined (any provider)',
    String(searched.length),
    String(located.length),
    pct(located.length, searched.length),
    `${anyOwn.length} (${pct(anyOwn.length, searched.length)})`,
  ]);
  out.push(
    table(['Provider', 'Places searched', 'Accepted', 'Hit rate', 'Accepted from the place’s own name (no hand-written query)'], rows),
    '',
  );
  out.push(input.acceptance, '');
  const both = searched.filter((r) => r.choice.agreeKm !== null);
  const within100 = both.filter((r) => r.choice.agreeKm! <= 0.1).length;
  const within1k = both.filter((r) => r.choice.agreeKm! <= 1).length;
  out.push(
    `Where both Photon and Nominatim accepted a result (${both.length} places), they agree within 100 m for ${within100} and within 1 km for ${within1k}. ` +
      'There is no ground truth here, so “accepted” means near the expected area with a matching name, not checked to 100 m.',
    '',
  );
  const onlyPhoton = searched.filter((r) => of(r, 'photon')?.accepted && !of(r, 'nominatim')?.accepted).map((r) => r.place.name);
  const onlyNominatim = searched.filter((r) => of(r, 'nominatim')?.accepted && !of(r, 'photon')?.accepted).map((r) => r.place.name);
  out.push(`Only Photon found: ${onlyPhoton.join(', ') || 'none'}.`, '');
  out.push(`Only Nominatim found: ${onlyNominatim.join(', ') || 'none'}.`, '');
  const req = input.requests;
  const hits = input.cacheHits;
  out.push(
    `Requests this run: Photon ${req.photon}, Nominatim ${req.nominatim}, GSI ${req.gsi}; answered from cache: Photon ${hits.photon}, Nominatim ${hits.nominatim}, GSI ${hits.gsi}.`,
    '',
  );

  // --- Places ------------------------------------------------------------------------------
  out.push('## Places', '');
  out.push(
    'Distance is from the expected point of the place’s area. Photon and Nominatim columns show each provider’s own verdict over all its queries.',
    '',
  );
  const placeRows = places.map((r) => {
    const c: Candidate | null = r.choice.chosen;
    const role = input.candidates.includes(r.place.id) ? ' (candidate)' : '';
    return [
      `${r.place.name}${r.place.nameLocal ? ` (${r.place.nameLocal})` : ''}${role}`,
      `${r.spec.areaLabel}, ${r.spec.radiusKm} km`,
      c ? c.query : '–',
      c ? c.hit.provider : '–',
      c ? fmtKm(c.distKm) : bestMiss(r) ? `(best miss at ${fmtKm(bestMiss(r)!.distKm)})` : '–',
      c ? 'yes' : 'no',
      c ? `“${c.hit.name}” (${c.hit.kind})` : r.choice.reason,
      verdict(of(r, 'photon')),
      verdict(of(r, 'nominatim')),
    ];
  });
  out.push(table(['Place', 'Expected area', 'Query that worked', 'Provider', 'Distance', 'Accepted', 'Result, or why not', 'Photon', 'Nominatim'], placeRows), '');

  const gsiRows = places.filter((r) => of(r, 'gsi'));
  if (gsiRows.length) {
    out.push('Addresses sent to GSI:', '');
    for (const r of gsiRows) {
      const g = of(r, 'gsi');
      const pois = (['photon', 'nominatim'] as Provider[]).map((p) => of(r, p)).filter((o) => o?.accepted && o.best && g?.best);
      const agree = pois.map((o) => `${o!.provider} ${fmtKm(distanceKm(o!.best!.hit, g!.best!.hit))} away`).join(', ');
      out.push(`- ${r.place.name}: “${r.spec.address}” → ${verdict(g)}${agree ? ` (named results: ${agree})` : ''}`);
    }
    out.push('');
  }

  out.push('### Unlocated', '');
  for (const r of places.filter((p) => p.place.located === 'none')) out.push(`- **${r.place.name}** (${r.spec.areaLabel}): ${r.choice.reason}`);
  out.push('');

  out.push('### Queries tried', '');
  for (const r of searched) out.push(`- ${r.place.name}: ${r.spec.queries.map((q) => `“${q.q}” (${q.kind})`).join(', ')}${r.spec.address ? `; address “${r.spec.address}”` : ''}`);
  out.push('');

  // --- Mapping -----------------------------------------------------------------------------
  out.push('## Grid cells', '');
  out.push(
    table(
      ['Cell', 'Date', 'Column', 'Text', 'Event', 'Time', 'Backup of', 'Note'],
      input.grid.map((g) => [g.ref, g.date, g.column, g.text, `${g.eventId}: ${g.title}`, g.time, g.backupOf || '–', g.note]),
    ),
    '',
  );

  out.push('## Notes lines', '');
  out.push(table(['Cell', 'Date', 'Line', 'Became'], input.notes.map((n) => [n.ref, n.date, n.line, n.outcome])), '');

  out.push('## Candidates (not placed yet)', '');
  for (const id of input.candidates) {
    const p = state.places[id];
    if (p) out.push(`- ${p.name}${p.notes ? ` — ${p.notes}` : ''}${p.located === 'none' ? ' (unlocated)' : ''}`);
  }
  out.push('');

  out.push('## Review of the search results', '');
  for (const n of input.reviewNotes) out.push(`- ${n}`);
  out.push('');

  out.push('## Transport', '');
  out.push(
    'The sheet writes a ride as a row of its own. The app keeps it as the transport between two stops, so each ride was attached to the stretch of the day it covers. Where a ride names a place that is not otherwise a stop that day, the place was added as a stop. Times, costs, bookings and notes moved with each ride.',
    '',
  );
  if (input.transport.length === 0) out.push('Nothing had to change.');
  else out.push(table(['Day', 'What changed'], input.transport.map((n) => [n.date, n.text])));
  out.push('');

  out.push('## Names', '');
  out.push(
    'In the app a block is called by its place, and a few words of your own sit under it. Where a title in the sheet only repeated the place, nothing is kept under it. These are the blocks whose title said more: the place\'s name was taken out of it and the rest kept as the words, or the whole title kept when it does not mention the place.',
    '',
  );
  if (input.named.length === 0) out.push('No title said more than its place.');
  else out.push(table(['Day', 'What changed'], input.named.map((n) => [n.date, n.text])));
  out.push('');

  out.push('## Judgment calls', '');
  for (const j of input.judgmentCalls) out.push(`- ${j}`);
  out.push('');

  writeFileSync(path, out.join('\n'));
}

function bestMiss(r: PlaceRecord): Candidate | null {
  const misses = r.outcomes.map((o) => o.best).filter((c): c is Candidate => !!c);
  misses.sort((a, b) => b.score - a.score || a.distKm - b.distKm);
  return misses[0] ?? null;
}


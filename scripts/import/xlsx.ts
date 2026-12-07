/**
 * A small reader for .xlsx workbooks: cell values, merged ranges and hyperlinks of each sheet.
 * Only what the sheet import needs; styles, formulas and drawings are ignored.
 */
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';

export interface XmlNode {
  /** Local name, without any namespace prefix. */
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, body: string) => {
    if (body.startsWith('#x')) return String.fromCodePoint(parseInt(body.slice(2), 16));
    if (body.startsWith('#')) return String.fromCodePoint(parseInt(body.slice(1), 10));
    return ENTITIES[body] ?? whole;
  });
}

function localName(qname: string): string {
  const i = qname.indexOf(':');
  return i === -1 ? qname : qname.slice(i + 1);
}

/** Parses well-formed XML into a tree. Enough for the files Excel writes. */
export function parseXml(src: string): XmlNode {
  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  const token = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<(\/?)([^\s>/]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  let last = 0;
  for (let m = token.exec(src); m !== null; m = token.exec(src)) {
    const top = stack[stack.length - 1]!;
    if (m.index > last) top.text += decodeEntities(src.slice(last, m.index));
    last = token.lastIndex;
    if (m[1] !== undefined) {
      top.text += m[1];
      continue;
    }
    const tag = m[3];
    if (tag === undefined) continue; // comment, declaration
    if (m[2] === '/') {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    const attrRe = /([^\s=>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    for (let a = attrRe.exec(m[4] ?? ''); a !== null; a = attrRe.exec(m[4] ?? '')) {
      attrs[a[1]!] = decodeEntities(a[2] ?? a[3] ?? '');
    }
    const node: XmlNode = { name: localName(tag), attrs, children: [], text: '' };
    top.children.push(node);
    if (m[5] !== '/') stack.push(node);
  }
  return root;
}

export function child(node: XmlNode, name: string): XmlNode | undefined {
  return node.children.find((c) => c.name === name);
}

export function children(node: XmlNode, name: string): XmlNode[] {
  return node.children.filter((c) => c.name === name);
}

/** Every descendant with this name, depth first. */
export function descendants(node: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] {
  for (const c of node.children) {
    if (c.name === name) out.push(c);
    descendants(c, name, out);
  }
  return out;
}

/** Attribute by local name, so `r:id` is found as `id` whatever the prefix. */
function attr(node: XmlNode, name: string): string | undefined {
  if (name in node.attrs) return node.attrs[name];
  for (const [k, v] of Object.entries(node.attrs)) if (localName(k) === name && k.includes(':')) return v;
  return undefined;
}

/** Column letters to a 1-based index: A → 1, AB → 28. */
export function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

/** 1-based index to column letters: 28 → AB. */
export function colLetters(index: number): string {
  let s = '';
  for (let n = index; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export interface CellRef {
  col: number;
  row: number;
}

export function parseRef(ref: string): CellRef {
  const m = /^([A-Z]+)(\d+)$/i.exec(ref.replace(/\$/g, ''));
  if (!m) throw new Error(`Bad cell reference: ${ref}`);
  return { col: colIndex(m[1]!), row: Number(m[2]) };
}

export function refOf(col: number, row: number): string {
  return `${colLetters(col)}${row}`;
}

export interface Range {
  top: number;
  left: number;
  bottom: number;
  right: number;
  ref: string;
}

export type CellValue = string | number | boolean;

export interface Sheet {
  name: string;
  /** Keyed by reference ("B8"). Empty cells are absent. */
  cells: Map<string, CellValue>;
  merges: Range[];
  /** Keyed by reference. External links only. */
  hyperlinks: Map<string, string>;
}

export interface Workbook {
  /** True for the 1904 date system. */
  date1904: boolean;
  sheets: Sheet[];
}

/** Excel escapes some control characters as _xHHHH_. */
function unescapeExcel(s: string): string {
  return s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

/** Text of a shared or inline string, skipping phonetic runs. */
function stringItemText(si: XmlNode): string {
  let out = '';
  for (const c of si.children) {
    if (c.name === 't') out += c.text;
    else if (c.name === 'r') for (const t of children(c, 't')) out += t.text;
  }
  return unescapeExcel(out).replace(/\r\n?/g, '\n');
}

function resolveTarget(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

function relsPath(part: string): string {
  const i = part.lastIndexOf('/');
  return `${part.slice(0, i)}/_rels/${part.slice(i + 1)}.rels`;
}

function readRels(files: Record<string, Uint8Array>, part: string): Map<string, { target: string; external: boolean }> {
  const out = new Map<string, { target: string; external: boolean }>();
  const raw = files[relsPath(part)];
  if (!raw) return out;
  for (const rel of descendants(parseXml(strFromU8(raw)), 'Relationship')) {
    const id = rel.attrs.Id;
    const target = rel.attrs.Target;
    if (id && target !== undefined) out.set(id, { target, external: rel.attrs.TargetMode === 'External' });
  }
  return out;
}

export function readWorkbook(path: string): Workbook {
  const files = unzipSync(new Uint8Array(readFileSync(path)), {
    // Skip images and other media: only XML parts are needed.
    filter: (f) => f.name.endsWith('.xml') || f.name.endsWith('.rels'),
  });
  const text = (name: string): string => {
    const raw = files[name];
    if (!raw) throw new Error(`Missing part in workbook: ${name}`);
    return strFromU8(raw);
  };

  const shared: string[] = [];
  if (files['xl/sharedStrings.xml']) {
    for (const si of children(child(parseXml(text('xl/sharedStrings.xml')), 'sst')!, 'si')) shared.push(stringItemText(si));
  }

  const wbXml = parseXml(text('xl/workbook.xml'));
  const wb = child(wbXml, 'workbook')!;
  const date1904 = ['1', 'true'].includes(child(wb, 'workbookPr')?.attrs.date1904 ?? '');
  const wbRels = readRels(files, 'xl/workbook.xml');

  const sheets: Sheet[] = [];
  for (const s of descendants(wb, 'sheet')) {
    const rid = attr(s, 'id');
    const rel = rid ? wbRels.get(rid) : undefined;
    if (!rel) continue;
    const part = resolveTarget('xl/workbook.xml', rel.target);
    const ws = child(parseXml(text(part)), 'worksheet')!;

    const cells = new Map<string, CellValue>();
    for (const c of descendants(child(ws, 'sheetData') ?? ws, 'c')) {
      const ref = c.attrs.r;
      if (!ref) continue;
      const t = c.attrs.t ?? 'n';
      const v = child(c, 'v')?.text;
      let value: CellValue | undefined;
      if (t === 's' && v !== undefined) value = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') value = stringItemText(child(c, 'is') ?? c);
      else if (t === 'str' || t === 'e') value = v !== undefined ? unescapeExcel(v) : undefined;
      else if (t === 'b') value = v === '1';
      else if (v !== undefined && v !== '') value = Number(v);
      if (value !== undefined && value !== '') cells.set(ref, value);
    }

    const merges: Range[] = [];
    for (const mc of descendants(child(ws, 'mergeCells') ?? { name: '', attrs: {}, children: [], text: '' }, 'mergeCell')) {
      const ref = mc.attrs.ref;
      if (!ref) continue;
      const [a, b = a] = ref.split(':') as [string, string?];
      const p = parseRef(a);
      const q = parseRef(b);
      merges.push({ top: p.row, left: p.col, bottom: q.row, right: q.col, ref });
    }

    const hyperlinks = new Map<string, string>();
    const sheetRels = readRels(files, part);
    for (const h of descendants(child(ws, 'hyperlinks') ?? { name: '', attrs: {}, children: [], text: '' }, 'hyperlink')) {
      const hid = attr(h, 'id');
      const target = hid ? sheetRels.get(hid) : undefined;
      if (h.attrs.ref && target?.external) hyperlinks.set(h.attrs.ref, target.target);
    }

    sheets.push({ name: s.attrs.name ?? part, cells, merges, hyperlinks });
  }
  return { date1904, sheets };
}

/** An Excel date serial to 'YYYY-MM-DD'. */
export function serialToDate(serial: number, date1904 = false): string {
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return new Date(epoch + Math.round(serial) * 86_400_000).toISOString().slice(0, 10);
}

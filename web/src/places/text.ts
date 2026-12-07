/**
 * Reading place names and queries: Japanese script, Japanese street addresses, name likeness, and
 * a plain-words label for an OpenStreetMap tag. Pure functions, no React.
 */

/** Kanji, kana and the marks that live inside Japanese words. */
const JA_CHAR = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々〆ヶ]`;
const JA = new RegExp(JA_CHAR, 'u');

/** NFKC folds full-width digits, letters and dashes to ASCII; runs of space become one. */
export function fold(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

/** True when the text holds any kanji or kana. */
export function hasJapanese(text: string): boolean {
  return JA.test(text);
}

const PREFECTURES = [
  '北海道', '青森県', '岩手県', '宮城県', '秋田県', '山形県', '福島県', '茨城県', '栃木県', '群馬県',
  '埼玉県', '千葉県', '東京都', '神奈川県', '新潟県', '富山県', '石川県', '福井県', '山梨県', '長野県',
  '岐阜県', '静岡県', '愛知県', '三重県', '滋賀県', '京都府', '大阪府', '兵庫県', '奈良県', '和歌山県',
  '鳥取県', '島根県', '岡山県', '広島県', '山口県', '徳島県', '香川県', '愛媛県', '高知県', '福岡県',
  '佐賀県', '長崎県', '熊本県', '大分県', '宮崎県', '鹿児島県', '沖縄県',
];

const ADDRESS_PATTERNS: RegExp[] = [
  // A prefecture, then a city, ward, town, village or district: 東京都千代田区, 北海道函館市.
  new RegExp(String.raw`(?:${PREFECTURES.join('|')})${JA_CHAR}{1,8}?[市区町村郡]`, 'u'),
  // A city or district, then a ward, town or village inside it: 札幌市中央区, 函館市若松町.
  new RegExp(String.raw`${JA_CHAR}{1,6}[市郡]${JA_CHAR}{1,8}?[区町村]`, 'u'),
  // Chome: 北1条西2丁目, 丸の内一丁目.
  /(?:\d+|[一二三四五六七八九十]+)丁目/u,
  // Banchi and go: 9番地, 12番13号. A lone "3号" is a building or a road, not an address.
  /\d+\s*番(?:地|\s*\d|$)/u,
  // A block number after Japanese text: 若松町12-13, 丸の内1-9-1.
  new RegExp(String.raw`${JA_CHAR}\s*\d+(?:\s*[-‐−ーの]\s*\d+)+`, 'u'),
  // A postcode mark: 〒100-0005.
  /〒\s*\d{3}-?\d{4}/u,
];

/**
 * True for text that reads like a Japanese street address: Japanese script plus a prefecture and
 * city, a city and ward or town, a chome, banchi or go, a block number such as 12-13, or a 〒
 * postcode. Place names that merely contain 市 or 都 (函館朝市, 東京都庁, 札幌市時計台) are not
 * addresses.
 */
export function looksLikeJapaneseAddress(text: string): boolean {
  const s = fold(text);
  if (!hasJapanese(s)) return false;
  return ADDRESS_PATTERNS.some((re) => re.test(s));
}

/**
 * A name as written for people: OpenStreetMap joins several values with ";", which reads better
 * as a comma.
 */
export function cleanName(name: string): string {
  return fold(name)
    .replace(/\s*;\s*/g, ', ')
    .replace(/^,\s*|,\s*$/g, '');
}

/** A name reduced for comparing: folded, lower case, without brackets, punctuation or spaces. */
export function nameKey(name: string): string {
  return fold(name)
    .toLowerCase()
    .replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]/g, '')
    .replace(/[\p{P}\p{S}\s]+/gu, '');
}

function bigrams(s: string): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

/** Dice likeness of two reduced names, 0..1. */
function likeness(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const ga = bigrams(a);
  const gb = bigrams(b);
  let common = 0;
  for (const [g, n] of ga) common += Math.min(n, gb.get(g) ?? 0);
  return (2 * common) / (a.length - 1 + (b.length - 1));
}

/**
 * True when two places carry the same name in any of their spellings: equal once reduced, or
 * close enough that only spacing or a word ending differs. "Clock Mechanism of Sapporo Clock
 * Tower" is not "Sapporo Clock Tower".
 */
export function similarNames(a: { name: string; nameLocal: string }, b: { name: string; nameLocal: string }): boolean {
  const as = [a.name, a.nameLocal].filter(Boolean).map(nameKey).filter(Boolean);
  const bs = [b.name, b.nameLocal].filter(Boolean).map(nameKey).filter(Boolean);
  return as.some((x) => bs.some((y) => likeness(x, y) >= 0.8));
}

/** Sentence-case words from an OpenStreetMap value: "train_station" → "Train station". */
function words(value: string): string {
  const s = value.replace(/[_:]+/g, ' ').trim();
  return s ? s[0]!.toUpperCase() + s.slice(1) : '';
}

const KINDS: Record<string, string> = {
  'railway=station': 'Station',
  'railway=halt': 'Station',
  'railway=subway_entrance': 'Station entrance',
  'railway=tram_stop': 'Tram stop',
  'railway=platform': 'Platform',
  'public_transport=station': 'Station',
  'public_transport=platform': 'Platform',
  'public_transport=stop_position': 'Stop',
  'building=train_station': 'Station',
  'highway=bus_stop': 'Bus stop',
  'highway=footway': 'Footpath',
  'highway=path': 'Path',
  'highway=steps': 'Steps',
  'highway=pedestrian': 'Pedestrian street',
  'highway=elevator': 'Lift',
  'amenity=restaurant': 'Restaurant',
  'amenity=cafe': 'Café',
  'amenity=fast_food': 'Fast food',
  'amenity=bar': 'Bar',
  'amenity=pub': 'Pub',
  'amenity=izakaya': 'Izakaya',
  'amenity=marketplace': 'Market',
  'amenity=parking': 'Car park',
  'amenity=parking_entrance': 'Car park entrance',
  'amenity=bicycle_parking': 'Bicycle parking',
  'amenity=place_of_worship': 'Place of worship',
  'amenity=bus_station': 'Bus station',
  'amenity=ferry_terminal': 'Ferry terminal',
  'amenity=toilets': 'Toilets',
  'amenity=theatre': 'Theatre',
  'amenity=cinema': 'Cinema',
  'amenity=onsen': 'Onsen',
  'amenity=public_bath': 'Public bath',
  'tourism=museum': 'Museum',
  'tourism=attraction': 'Attraction',
  'tourism=viewpoint': 'Viewpoint',
  'tourism=hotel': 'Hotel',
  'tourism=hostel': 'Hostel',
  'tourism=guest_house': 'Guest house',
  'tourism=apartment': 'Apartment',
  'tourism=artwork': 'Artwork',
  'tourism=gallery': 'Gallery',
  'tourism=theme_park': 'Theme park',
  'tourism=zoo': 'Zoo',
  'tourism=aquarium': 'Aquarium',
  'tourism=information': 'Information',
  'leisure=park': 'Park',
  'leisure=garden': 'Garden',
  'man_made=tower': 'Tower',
  'natural=peak': 'Peak',
  'place=city': 'City',
  'place=town': 'Town',
  'place=village': 'Village',
  'place=suburb': 'Area',
  'place=quarter': 'Area',
  'place=neighbourhood': 'Neighbourhood',
  'place=house': 'Address',
  'shop=convenience': 'Convenience store',
  'shop=supermarket': 'Supermarket',
  'shop=department_store': 'Department store',
  'shop=mall': 'Shopping centre',
  'boundary=administrative': 'Area',
};

/** What kind of place an OpenStreetMap key and value describe, in plain words: "Station", "Café". */
export function kindLabel(key: string, value: string): string {
  const known = KINDS[`${key}=${value}`];
  if (known) return known;
  if (key === 'historic') return value === 'yes' ? 'Historic site' : words(value);
  if (key === 'shop') return value === 'yes' ? 'Shop' : `${words(value)} shop`;
  if (key === 'highway') return 'Street';
  if (value === 'yes' || value === '') return words(key);
  return words(value);
}

/** Paths, steps, stops, entrances and car parks: real spots, but rarely what a search means. */
const MINOR = new Set([
  'highway=footway', 'highway=path', 'highway=steps', 'highway=pedestrian', 'highway=service', 'highway=bus_stop',
  'highway=platform', 'highway=elevator', 'highway=corridor', 'railway=subway_entrance', 'railway=platform',
  'public_transport=platform', 'public_transport=stop_position', 'amenity=parking', 'amenity=parking_entrance',
  'amenity=bicycle_parking', 'amenity=toilets', 'amenity=vending_machine', 'amenity=bench', 'amenity=waste_basket',
]);

export function isMinorKind(key: string, value: string): boolean {
  return MINOR.has(`${key}=${value}`) || key === 'entrance';
}

/** Joins the parts of a detail line, dropping blanks, repeats and the place's own name. */
export function detailLine(parts: (string | undefined | null)[], name = ''): string {
  const seen = new Set([nameKey(name)]);
  const out: string[] = [];
  for (const p of parts) {
    const s = p ? fold(p) : '';
    const k = nameKey(s);
    if (!s || seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out.join(', ');
}

import { fretMidi, mod, pcFromName, pcName } from './theory';

/** Canonical quality → intervals. Aliases map onto these. */
const QUALITY_DEFS: { canon: string; aliases: string[]; intervals: number[] }[] = [
  { canon: '', aliases: ['', 'maj', 'M', 'major'], intervals: [0, 4, 7] },
  { canon: 'm', aliases: ['m', 'min', '-', 'mi', 'minor'], intervals: [0, 3, 7] },
  { canon: '7', aliases: ['7', 'dom7'], intervals: [0, 4, 7, 10] },
  { canon: 'maj7', aliases: ['maj7', 'M7', 'Δ', 'Δ7', 'ma7'], intervals: [0, 4, 7, 11] },
  { canon: 'm7', aliases: ['m7', 'min7', '-7', 'mi7'], intervals: [0, 3, 7, 10] },
  { canon: 'mmaj7', aliases: ['mmaj7', 'mM7', 'm(maj7)'], intervals: [0, 3, 7, 11] },
  { canon: 'dim', aliases: ['dim', '°'], intervals: [0, 3, 6] },
  { canon: 'dim7', aliases: ['dim7', '°7'], intervals: [0, 3, 6, 9] },
  { canon: 'm7b5', aliases: ['m7b5', 'ø', 'ø7', 'min7b5'], intervals: [0, 3, 6, 10] },
  { canon: 'aug', aliases: ['aug', '+'], intervals: [0, 4, 8] },
  { canon: 'aug7', aliases: ['aug7', '7#5', '+7', '7+5'], intervals: [0, 4, 8, 10] },
  { canon: 'sus2', aliases: ['sus2'], intervals: [0, 2, 7] },
  { canon: 'sus4', aliases: ['sus4', 'sus'], intervals: [0, 5, 7] },
  { canon: '7sus4', aliases: ['7sus4', '7sus'], intervals: [0, 5, 7, 10] },
  { canon: '6', aliases: ['6', 'maj6'], intervals: [0, 4, 7, 9] },
  { canon: 'm6', aliases: ['m6', 'min6'], intervals: [0, 3, 7, 9] },
  { canon: 'add9', aliases: ['add9', 'add2', '2'], intervals: [0, 2, 4, 7] },
  { canon: 'madd9', aliases: ['madd9', 'madd2', 'm(add9)'], intervals: [0, 2, 3, 7] },
  { canon: '9', aliases: ['9'], intervals: [0, 2, 4, 7, 10] },
  { canon: 'maj9', aliases: ['maj9', 'M9'], intervals: [0, 2, 4, 7, 11] },
  { canon: 'm9', aliases: ['m9', 'min9'], intervals: [0, 2, 3, 7, 10] },
  { canon: '5', aliases: ['5'], intervals: [0, 7] },
];

const ALIAS_MAP = new Map<string, (typeof QUALITY_DEFS)[number]>();
for (const q of QUALITY_DEFS) for (const a of q.aliases) ALIAS_MAP.set(a, q);

export interface ChordInfo {
  name: string;
  root: number;
  bass: number | null;
  quality: string; // canonical
  pcs: number[]; // pitch classes, root first
  preferFlats: boolean;
}

const CHORD_RE = /^([A-G])(#|b)?([^/]*?)(?:\/([A-G])(#|b)?)?$/;

export function parseChord(raw: string): ChordInfo | null {
  const name = raw.trim();
  const m = CHORD_RE.exec(name);
  if (!m) return null;
  const q = ALIAS_MAP.get(m[3]);
  if (!q) return null;
  const root = pcFromName(m[1], m[2] ?? '');
  const bass = m[4] ? pcFromName(m[4], m[5] ?? '') : null;
  return {
    name,
    root,
    bass,
    quality: q.canon,
    pcs: q.intervals.map((i) => mod(root + i, 12)),
    preferFlats: m[2] === 'b' || m[5] === 'b',
  };
}

export const isChord = (s: string) => parseChord(s) !== null;

export function chordName(c: ChordInfo, preferFlats = c.preferFlats): string {
  return pcName(c.root, preferFlats) + c.quality + (c.bass !== null ? '/' + pcName(c.bass, preferFlats) : '');
}

export function transposeChord(name: string, semis: number): string {
  const c = parseChord(name);
  if (!c || semis === 0) return name;
  const suffix = CHORD_RE.exec(name)![3];
  return (
    pcName(c.root + semis, c.preferFlats) + suffix + (c.bass !== null ? '/' + pcName(c.bass + semis, c.preferFlats) : '')
  );
}

/** Fret numbers for strings G C E A. */
export type Shape = [number, number, number, number];

// Common GCEA (high-G) shapes, keyed by root name + canonical quality.
const SHAPE_TABLE: Record<string, string> = {
  C: '0003', Cm: '0333', C7: '0001', Cmaj7: '0002', Cm7: '3333', C6: '0000', Csus4: '0013', Csus2: '0233', Cadd9: '0203', Caug: '1003',
  'C#': '1114', 'C#m': '1104', 'C#7': '1112',
  D: '2220', Dm: '2210', D7: '2223', Dmaj7: '2224', Dm7: '2213', Dsus4: '0230', Dsus2: '2200', D6: '2222',
  'D#': '0331', 'D#m': '3321', 'D#7': '3334',
  E: '1402', Em: '0432', E7: '1202', Em7: '0202', Emaj7: '1302',
  F: '2010', Fm: '1013', F7: '2313', Fmaj7: '5500', Fm7: '1313',
  'F#': '3121', 'F#m': '2120', 'F#7': '3424', 'F#m7': '2424',
  G: '0232', Gm: '0231', G7: '0212', Gmaj7: '0222', Gm7: '0211', Gsus4: '0233',
  'G#': '5343', 'G#m': '4342', 'G#7': '1323',
  A: '2100', Am: '2000', A7: '0100', Am7: '0000', Amaj7: '1100', Asus4: '2200',
  'A#': '3211', 'A#m': '3111', 'A#7': '1211', 'A#maj7': '3210',
  B: '4322', Bm: '4222', B7: '2322', Bm7: '2222',
};

function shapeKey(c: ChordInfo) {
  return pcName(c.root) + c.quality;
}

/** Find a playable voicing for any chord when it isn't in the table. */
export function generateShape(c: ChordInfo): Shape | null {
  const need = new Set(c.pcs);
  // With 5+ tones on 4 strings, the 5th may be dropped.
  const fifth = mod(c.root + 7, 12);
  let best: Shape | null = null;
  let bestScore = Infinity;
  for (let a = 0; a <= 9; a++)
    for (let b = 0; b <= 9; b++)
      for (let d = 0; d <= 9; d++)
        for (let e = 0; e <= 9; e++) {
          const frets: Shape = [a, b, d, e];
          const pcs = frets.map((f, s) => mod(fretMidi(s, f), 12));
          if (!pcs.every((p) => need.has(p))) continue;
          const have = new Set(pcs);
          let ok = true;
          for (const p of need) if (!have.has(p) && !(need.size > 4 && p === fifth)) ok = false;
          if (!ok || !have.has(c.root)) continue;
          const fretted = frets.filter((f) => f > 0);
          const span = fretted.length ? Math.max(...fretted) - Math.min(...fretted) : 0;
          if (span > 3) continue;
          const score = Math.max(0, ...frets) * 2 + span * 3 + fretted.length;
          if (score < bestScore) {
            bestScore = score;
            best = frets;
          }
        }
  return best;
}

const shapeCache = new Map<string, Shape | null>();

export function chordShape(name: string): Shape | null {
  const c = parseChord(name);
  if (!c) return null;
  const key = shapeKey(c);
  if (shapeCache.has(key)) return shapeCache.get(key)!;
  const table = SHAPE_TABLE[key];
  const shape = table ? (table.split('').map(Number) as Shape) : generateShape(c);
  shapeCache.set(key, shape);
  return shape;
}

export function shapeMidis(shape: Shape): number[] {
  return shape.map((f, s) => fretMidi(s, f));
}

/** The chord names shown in the chord library. */
export function libraryChords(): string[] {
  const roots = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const quals = ['', 'm', '7', 'm7', 'maj7', 'sus4', 'dim'];
  return roots.flatMap((r) => quals.map((q) => r + q));
}

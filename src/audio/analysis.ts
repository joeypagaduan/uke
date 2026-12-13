import { chordShape, parseChord, shapeMidis, transposeChord } from '../music/chords';
import { freqToMidi, mod } from '../music/theory';

export type Chroma = Float32Array; // length 12, index = pitch class (C=0)

const MIN_HZ = 240; // just under middle C, the lowest note on a high-G uke
const MAX_HZ = 2600;

/**
 * Pitch-class profile from a linear magnitude spectrum (bins 0..fftSize/2).
 * Uses spectral peaks only, so window leakage doesn't smear energy into neighbouring notes.
 */
export function chromaFromSpectrum(mags: Float32Array, sampleRate: number, fftSize: number): Chroma {
  const chroma = new Float32Array(12);
  const binHz = sampleRate / fftSize;
  const lo = Math.max(2, Math.floor(MIN_HZ / binHz));
  const hi = Math.min(mags.length - 2, Math.ceil(MAX_HZ / binHz));
  let peak = 0;
  for (let k = lo; k <= hi; k++) if (mags[k] > peak) peak = mags[k];
  if (peak <= 0) return chroma;
  const floor = peak * 0.03;
  for (let k = lo; k <= hi; k++) {
    const m = mags[k];
    if (m < floor || m < mags[k - 1] || m < mags[k + 1]) continue;
    // Parabolic interpolation for the true peak frequency.
    const a = mags[k - 1], b = m, c = mags[k + 1];
    const denom = a - 2 * b + c;
    const delta = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
    const midi = freqToMidi((k + delta) * binHz);
    const nearest = Math.round(midi);
    const cents = Math.abs(midi - nearest) * 100;
    const tuneWeight = cents < 30 ? 1 : cents < 45 ? 0.5 : 0.15;
    chroma[mod(nearest, 12)] += Math.sqrt(m) * tuneWeight;
  }
  return chroma;
}

/**
 * What's new since `before`: strings left ringing from earlier notes are subtracted
 * (allowing for some decay), so a freshly picked note stands out.
 */
export function chromaDelta(after: Chroma, before: Chroma | null, keep = 0.85): Chroma {
  if (!before) return after;
  const d = new Float32Array(12);
  for (let i = 0; i < 12; i++) d[i] = Math.max(0, after[i] - before[i] * keep);
  return d;
}

/** Convert analyser dB data to linear magnitudes. */
export function dbToMags(db: Float32Array, out = new Float32Array(db.length)): Float32Array {
  for (let i = 0; i < db.length; i++) out[i] = Number.isFinite(db[i]) ? 10 ** (db[i] / 20) : 0;
  return out;
}

// Harmonics 1..6 land on the note itself, +octave, +fifth, +2 oct, +major third, +fifth.
const HARMONICS: [number, number][] = [
  [0, 1],
  [0, 0.55],
  [7, 0.4],
  [0, 0.3],
  [4, 0.2],
  [7, 0.15],
];

export function templateFromMidis(midis: number[]): Chroma {
  const t = new Float32Array(12);
  for (const m of midis) for (const [iv, w] of HARMONICS) t[mod(m + iv, 12)] += Math.sqrt(w);
  return t;
}

export function cosine(a: Chroma, b: Chroma): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < 12; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

const templateCache = new Map<string, Chroma | null>();
/** Template for a chord as played on a uke (uses the actual voicing, so re-entrant G is accounted for). */
export function chordTemplate(name: string): Chroma | null {
  if (templateCache.has(name)) return templateCache.get(name)!;
  const shape = chordShape(name);
  let t: Chroma | null = null;
  if (shape) t = templateFromMidis(shapeMidis(shape));
  else {
    const c = parseChord(name);
    if (c) t = templateFromMidis(c.pcs.map((p) => 60 + p));
  }
  templateCache.set(name, t);
  return t;
}

export type Strictness = 'easy' | 'normal' | 'strict';
const THRESHOLDS: Record<Strictness, { min: number; margin: number }> = {
  easy: { min: 0.72, margin: 0.06 },
  normal: { min: 0.8, margin: 0.02 },
  strict: { min: 0.87, margin: 0 },
};

// Common chords are always considered, so a wrong chord that isn't in the song still loses.
const BASE_CANDIDATES = ['C', 'D', 'E', 'F', 'G', 'A', 'Bb', 'Am', 'Dm', 'Em', 'Bm', 'Gm', 'Cm', 'C7', 'G7', 'D7', 'A7', 'E7'];

export interface ChordMatch {
  ok: boolean;
  score: number; // similarity to the expected chord
  heard: string; // best-matching chord name
  heardScore: number;
}

/**
 * Is `expected` what was played? We verify rather than transcribe: it must be similar enough
 * and roughly the best fit among plausible alternatives. Chords are in sounding pitch
 * (apply capo/transpose before calling).
 */
export function matchChord(chroma: Chroma, expected: string, songChords: string[], strictness: Strictness = 'normal'): ChordMatch {
  const exp = chordTemplate(expected);
  if (!exp) return { ok: false, score: 0, heard: '?', heardScore: 0 };
  const score = cosine(chroma, exp);
  // Best rival, for the decision; the label slightly prefers chords that are in the song.
  const inSong = new Set(songChords);
  let rivalScore = 0;
  let heard = expected;
  let heardScore = score;
  let heardRank = score + 0.03;
  for (const name of new Set([...songChords, ...BASE_CANDIDATES])) {
    if (name === expected) continue;
    const t = chordTemplate(name);
    if (!t) continue;
    const s = cosine(chroma, t);
    rivalScore = Math.max(rivalScore, s);
    const rank = s + (inSong.has(name) ? 0.03 : 0);
    if (rank > heardRank) {
      heardRank = rank;
      heardScore = s;
      heard = name;
    }
  }
  const th = THRESHOLDS[strictness];
  const ok = score >= th.min && score >= rivalScore - th.margin;
  return { ok, score, heard: ok ? expected : heard, heardScore };
}

const NOTE_TEMPLATES = Array.from({ length: 12 }, (_, pc) => templateFromMidis([60 + pc]));

export interface NoteMatch {
  ok: boolean;
  heard: number | null; // midi
  cents: number;
}

/** Single expected note: pitch detector first, chroma as a fallback for octave errors. */
export function matchNote(
  expectedMidi: number,
  pitchHz: number | null,
  clarity: number,
  chroma: Chroma | null,
  strictness: Strictness = 'normal',
): NoteMatch {
  const maxCents = strictness === 'strict' ? 35 : 50;
  if (pitchHz && clarity > 0.85) {
    const midi = freqToMidi(pitchHz);
    const cents = (midi - expectedMidi) * 100;
    if (Math.abs(cents) <= maxCents) return { ok: true, heard: Math.round(midi), cents };
    // Octave error from the detector: same pitch class, accept unless strict.
    const pcOff = mod(Math.round(midi) - expectedMidi, 12);
    if (strictness !== 'strict' && pcOff === 0) return { ok: true, heard: Math.round(midi), cents: 0 };
    if (!chroma) return { ok: false, heard: Math.round(midi), cents };
  }
  if (chroma) {
    // Compare against each note's harmonic fingerprint, so an E's own overtones (B, G#) count for E.
    const total = chroma.reduce((a, b) => a + b, 0);
    if (total <= 0) return { ok: false, heard: null, cents: 0 };
    const scores = NOTE_TEMPLATES.map((t) => cosine(chroma, t));
    let best = 0;
    for (let i = 1; i < 12; i++) if (scores[i] > scores[best]) best = i;
    const exp = mod(expectedMidi, 12);
    const th = THRESHOLDS[strictness];
    const ok = scores[exp] >= th.min - 0.1 && scores[exp] >= scores[best] - th.margin;
    return { ok, heard: ok ? expectedMidi : 60 + best, cents: 0 };
  }
  return { ok: false, heard: null, cents: 0 };
}

/** Several notes at once in a tab (a pinch or partial chord): compare against their template. */
export function matchNoteGroup(chroma: Chroma, midis: number[], strictness: Strictness = 'normal'): boolean {
  return cosine(chroma, templateFromMidis(midis)) >= THRESHOLDS[strictness].min;
}

/** Sounding chord after capo and transposition (what the mic will hear). */
export function soundingChord(name: string, capo: number, transpose: number) {
  return transposeChord(name, capo + transpose);
}

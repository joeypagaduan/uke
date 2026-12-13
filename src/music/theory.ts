export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const LETTER_PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Ukulele strings in display order G C E A (high-G / re-entrant tuning). */
export const STRING_NAMES = ['G', 'C', 'E', 'A'];
export const UKE_OPEN_MIDI = [67, 60, 64, 69];

export const mod = (n: number, m: number) => ((n % m) + m) % m;

export function pcFromName(letter: string, accidental = ''): number {
  const base = LETTER_PC[letter.toUpperCase()];
  if (base === undefined) throw new Error(`bad note ${letter}`);
  const shift = accidental === '#' ? 1 : accidental === 'b' ? -1 : 0;
  return mod(base + shift, 12);
}

export function pcName(pc: number, preferFlats = false): string {
  return (preferFlats ? FLAT_NAMES : SHARP_NAMES)[mod(pc, 12)];
}

export const midiToFreq = (m: number) => 440 * 2 ** ((m - 69) / 12);
export const freqToMidi = (f: number) => 69 + 12 * Math.log2(f / 440);

export function midiName(m: number): string {
  const r = Math.round(m);
  return SHARP_NAMES[mod(r, 12)] + (Math.floor(r / 12) - 1);
}

export function fretMidi(stringIdx: number, fret: number): number {
  return UKE_OPEN_MIDI[stringIdx] + fret;
}

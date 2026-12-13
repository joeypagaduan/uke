import { describe, expect, it } from 'vitest';
import { chromaFromSpectrum, matchChord, matchNote } from '../src/audio/analysis';
import { renderPluck } from '../src/audio/pluck';
import { chordShape, shapeMidis } from '../src/music/chords';
import { midiToFreq } from '../src/music/theory';

const SR = 48000;
const N = 8192;

function fftMags(x: Float32Array): Float32Array {
  const n = x.length;
  const re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const w = 0.42 - 0.5 * Math.cos((2 * Math.PI * i) / n) + 0.08 * Math.cos((4 * Math.PI * i) / n); // Blackman, like AnalyserNode
    re[i] = x[i] * w;
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
        const vi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
      }
  }
  const mags = new Float32Array(n / 2);
  for (let i = 0; i < n / 2; i++) mags[i] = Math.hypot(re[i], im[i]) / n;
  return mags;
}

function strum(chord: string, noise = 0): Float32Array {
  const buf = new Float32Array(SR);
  shapeMidis(chordShape(chord)!).forEach((m, s) => renderPluck(buf, Math.round(s * 0.012 * SR), midiToFreq(m), SR, 0.3, s + 1));
  if (noise) for (let i = 0; i < buf.length; i++) buf[i] += (Math.random() * 2 - 1) * noise;
  return buf.subarray(Math.round(0.03 * SR), Math.round(0.03 * SR) + N);
}

const chroma = (x: Float32Array) => chromaFromSpectrum(fftMags(x), SR, N);

describe('chord matching on synthesized ukulele', () => {
  const songChords = ['C', 'G', 'Am', 'F'];
  for (const c of songChords) {
    it(`recognises ${c}`, () => {
      const m = matchChord(chroma(strum(c)), c, songChords);
      expect(m.ok, `score ${m.score.toFixed(2)} heard ${m.heard} ${m.heardScore.toFixed(2)}`).toBe(true);
    });
  }
  it('still works with background noise', () => {
    expect(matchChord(chroma(strum('Am', 0.02)), 'Am', songChords).ok).toBe(true);
  });
  const wrong: [string, string][] = [['C', 'Am'], ['G', 'C'], ['F', 'Dm'], ['Am', 'F'], ['G7', 'G'], ['Em', 'G']];
  for (const [played, expected] of wrong) {
    it(`rejects ${played} when ${expected} is expected`, () => {
      const m = matchChord(chroma(strum(played)), expected, [...songChords, played]);
      expect(m.ok, `score ${m.score.toFixed(2)} heard ${m.heard}`).toBe(false);
      expect(m.heard).toBe(played);
    });
  }
});

describe('note matching', () => {
  it('accepts the right note via chroma fallback and rejects a wrong one', () => {
    const buf = new Float32Array(SR);
    renderPluck(buf, 0, midiToFreq(64), SR);
    const c = chroma(buf.subarray(1000, 1000 + N));
    expect(matchNote(64, null, 0, c).ok).toBe(true);
    expect(matchNote(65, null, 0, c).ok).toBe(false);
  });
  it('accepts detector pitch within tolerance', () => {
    expect(matchNote(69, 441, 0.95, null).ok).toBe(true);
    expect(matchNote(69, 466, 0.95, null).ok).toBe(false);
  });
});

import { chromaDelta } from '../src/audio/analysis';
describe('picked notes over ringing strings', () => {
  it('finds the new note when earlier notes still ring', () => {
    const buf = new Float32Array(SR * 2);
    // C, E and A picked earlier and left ringing; then G is picked.
    [60, 64, 69].forEach((m, k) => renderPluck(buf, Math.round(k * 0.3 * SR), midiToFreq(m), SR, 0.3, k + 1));
    const tNew = Math.round(1.2 * SR);
    renderPluck(buf, tNew, midiToFreq(67), SR, 0.3, 9);
    const before = chroma(buf.subarray(tNew - N, tNew));
    const after = chroma(buf.subarray(tNew + Math.round(0.17 * SR) - N, tNew + Math.round(0.17 * SR)));
    expect(matchNote(67, null, 0, chromaDelta(after, before)).ok).toBe(true);
    expect(matchNote(64, null, 0, chromaDelta(after, before)).ok).toBe(false);
  });
});

import type { Song, SongEvent } from '../song/model';

/** One thing the player should do at a moment in time: a strum, a chuck, or a picked note. */
export interface Target {
  beat: number;
  eventId: number;
  slot: number; // index into the strum pattern, -1 if none
  kind: 'strum' | 'chuck' | 'note';
  dir: 'D' | 'U' | null;
}

export function eventTargets(song: Song, e: SongEvent): Target[] {
  if (e.kind === 'notes') return [{ beat: e.beat, eventId: e.id, slot: -1, kind: 'note', dir: null }];
  const p = e.pattern;
  if (!p) return [{ beat: e.beat, eventId: e.id, slot: -1, kind: 'strum', dir: null }];
  const bpb = song.beatsPerBar;
  const slotBeats = bpb / p.length;
  const out: Target[] = [];
  const end = e.beat + e.beats - 1e-9;
  for (let bar = Math.floor(e.beat / bpb); bar * bpb < end; bar++) {
    for (let i = 0; i < p.length; i++) {
      const t = bar * bpb + i * slotBeats;
      if (t < e.beat - 1e-9 || t >= end || p[i] === '-') continue;
      out.push({ beat: t, eventId: e.id, slot: i, kind: p[i] === 'X' ? 'chuck' : 'strum', dir: p[i] === 'X' ? null : (p[i] as 'D' | 'U') });
    }
  }
  // Chord change lands on a rest: still expect a strum to start it.
  if (!out.length) out.push({ beat: e.beat, eventId: e.id, slot: -1, kind: 'strum', dir: null });
  return out;
}

export function targetsInRange(song: Song, fromEvent: number, toEvent: number): Target[] {
  const out: Target[] = [];
  for (let i = fromEvent; i <= toEvent; i++) out.push(...eventTargets(song, song.events[i]));
  return out;
}

/** Index of the event sounding at `beat` (binary search). */
export function eventAt(song: Song, beat: number): number {
  const ev = song.events;
  let lo = 0, hi = ev.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ev[mid].beat <= beat + 1e-9) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

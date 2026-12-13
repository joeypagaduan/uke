import { chromaDelta, matchChord, matchNote, matchNoteGroup, soundingChord, type Chroma } from '../audio/analysis';
import { audio, type Onset } from '../audio/engine';
import { settings } from '../settings';
import type { Song, SongEvent } from '../song/model';
import { eventTargets, type Target } from './targets';

/** How long after an attack to look at the spectrum (lets the attack settle into notes). */
const EVAL_DELAY = 0.17;

export interface Judgement {
  ok: boolean;
  heard: string; // what we think was played, for feedback
}

/** Check the sound right now against what an event expects. */
export function judge(song: Song, e: SongEvent, transpose: number, before: Chroma | null = null): Judgement {
  const strictness = settings.get().strictness;
  const full = audio.chroma();
  if (!full) return { ok: false, heard: '' };
  // Strums re-sound every string, so look at everything; picked notes ring on, so look at what's new.
  const chroma = e.kind === 'chord' ? full : chromaDelta(full, before);
  if (e.kind === 'chord') {
    const expected = soundingChord(e.chord, song.capo, transpose);
    const all = song.chords.map((c) => soundingChord(c, song.capo, transpose));
    const m = matchChord(chroma, expected, all, strictness);
    return { ok: m.ok, heard: m.ok ? e.chord : m.heard === expected ? 'not quite' : soundingChord(m.heard, -song.capo, -transpose) };
  }
  if (e.notes.length === 1) {
    const p = audio.pitch();
    const m = matchNote(e.notes[0].midi + song.capo, p.hz, p.clarity, chroma, strictness);
    return { ok: m.ok, heard: m.heard !== null ? noteLabel(m.heard - song.capo) : '' };
  }
  return { ok: matchNoteGroup(chroma, e.notes.map((n) => n.midi + song.capo), strictness), heard: '' };
}

function noteLabel(midi: number) {
  return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][((midi % 12) + 12) % 12];
}

/** Snapshot the sound at the attack, then call back once the new notes have settled. */
function evalAfter(onset: Onset, fn: (before: Chroma | null) => void): number {
  const ctx = audio.context();
  const before = audio.chroma();
  const ms = Math.max(0, (onset.time + EVAL_DELAY - ctx.currentTime) * 1000);
  return window.setTimeout(() => fn(before), ms);
}

// ---------------------------------------------------------------- Wait mode

export interface WaitCallbacks {
  onResult(eventId: number, j: Judgement): void;
  onAdvance(nextIndex: number): void;
  onDone(): void;
}

/** The song moves only when you play the right thing. */
export class WaitSession {
  private unsub: (() => void) | null = null;
  private busy = false;
  private timer = 0;
  private lastHit = -1; // onset time of the last correct play

  constructor(
    private song: Song,
    public index: number,
    private lastIndex: number,
    private transpose: number,
    private cb: WaitCallbacks,
  ) {}

  start() {
    // Audio input is unreliable for a moment after the mic switches on.
    const ignoreUntil = audio.context().currentTime + 0.6;
    this.unsub = audio.onOnset((o) => {
      if (o.time < ignoreUntil) return;
      // One pluck can re-trigger as it rings; don't judge that echo against the next note.
      if (this.busy || o.time - this.lastHit < 0.25) return;
      this.busy = true;
      this.timer = evalAfter(o, (before) => {
        this.busy = false;
        const e = this.song.events[this.index];
        if (!e) return;
        const j = judge(this.song, e, this.transpose, before);
        this.cb.onResult(e.id, j);
        if (j.ok) {
          this.lastHit = o.time;
          this.advance();
        }
      });
    });
  }

  advance() {
    if (this.index >= this.lastIndex) {
      this.cb.onDone();
      return;
    }
    this.index++;
    this.cb.onAdvance(this.index);
  }

  stop() {
    this.unsub?.();
    clearTimeout(this.timer);
  }
}

// ---------------------------------------------------------- Play-along mode

export type Grade = 'good' | 'ok' | 'bad';

export interface PassSummary {
  targets: number;
  onTime: number;
  chordChecks: number;
  chordRight: number;
  meanOffsetMs: number; // + = late, - = early
  extras: number;
}

export interface PlayCallbacks {
  onGrade(eventId: number, g: Grade): void;
  onPassEnd(s: PassSummary): void;
  onFinished(): void;
}

interface LiveTarget extends Target {
  pass: number;
  time: number; // AudioContext time it should be heard
  hit: boolean;
  offset: number;
  chordOk: boolean | null;
  closed: boolean;
}

export class PlaySession {
  private unsub: (() => void) | null = null;
  private interval = 0;
  private t0 = 0; // when fromBeat of pass 0 is heard
  private beatDur = 0;
  private passDur = 0;
  private nextClick = 0; // beats since t0 (negative = count-in)
  private live: LiveTarget[] = [];
  private currentPass = 0;
  private extras = 0;
  private window = 0.1;
  private latency = 0; // fixed for the session so timing is consistent
  private fromBeat: number;
  private toBeat: number;
  private timers = new Set<number>();
  running = false;

  constructor(
    private song: Song,
    private fromEvent: number,
    private toEvent: number,
    private speed: number,
    private loop: boolean,
    private transpose: number,
    private cb: PlayCallbacks,
  ) {
    this.fromBeat = song.events[fromEvent].beat;
    const last = song.events[toEvent];
    this.toBeat = last.beat + last.beats;
  }

  get bpm() {
    return this.song.tempo * this.speed;
  }

  private get passBeats() {
    return this.toBeat - this.fromBeat;
  }

  /** Song position (in beats) of what's being heard right now. Negative-relative during count-in. */
  beatNow(): number {
    const ctx = audio.context();
    const heard = ctx.currentTime - (ctx.outputLatency || 0);
    const elapsed = (heard - this.t0) / this.beatDur;
    if (elapsed < 0) return this.fromBeat + elapsed;
    return this.fromBeat + (this.loop ? elapsed % this.passBeats : elapsed);
  }

  start() {
    const ctx = audio.context();
    this.beatDur = 60 / this.bpm;
    this.latency = audio.latency();
    this.passDur = this.passBeats * this.beatDur;
    const countIn = this.song.beatsPerBar;
    this.t0 = ctx.currentTime + 0.25 + countIn * this.beatDur;
    this.nextClick = -countIn;
    this.running = true;
    this.addPass(0);
    if (this.loop) this.addPass(1);
    let minGap = Infinity;
    for (let i = 1; i < this.live.length; i++) {
      const g = this.live[i].time - this.live[i - 1].time;
      if (g > 0) minGap = Math.min(minGap, g);
    }
    this.window = Math.min(0.14, Math.max(0.05, (Number.isFinite(minGap) ? minGap : 1) * 0.45));
    this.unsub = audio.onOnset((o) => this.handleOnset(o));
    this.interval = window.setInterval(() => this.tick(), 25);
    this.tick();
  }

  private addPass(pass: number) {
    const base = this.t0 + pass * this.passDur;
    for (let i = this.fromEvent; i <= this.toEvent; i++)
      for (const t of eventTargets(this.song, this.song.events[i]))
        this.live.push({ ...t, pass, time: base + (t.beat - this.fromBeat) * this.beatDur, hit: false, offset: 0, chordOk: null, closed: false });
  }

  private tick() {
    const ctx = audio.context();
    const bpb = this.song.beatsPerBar;
    // Schedule metronome clicks a little ahead.
    while (this.t0 + this.nextClick * this.beatDur < ctx.currentTime + 0.12) {
      if (!this.loop && this.nextClick >= this.passBeats) break;
      const when = this.t0 + this.nextClick * this.beatDur;
      const rel = this.nextClick < 0 ? this.nextClick : this.nextClick % this.passBeats;
      const songBeat = this.fromBeat + rel;
      const accent = Math.abs(songBeat - Math.round(songBeat / bpb) * bpb) < 1e-6;
      if (settings.get().clickSound || this.nextClick < 0) audio.click(Math.max(when, ctx.currentTime), accent);
      this.nextClick++;
    }
    // Close targets whose window has passed.
    const now = ctx.currentTime - this.latency;
    for (const t of this.live) {
      // Small grace so an onset still in flight from the audio thread isn't lost.
      if (t.closed || t.time + this.window + 0.06 > now) continue;
      if (!t.hit || t.chordOk !== null || t.kind === 'chuck') this.close(t);
    }
    // Finish the current pass once all its targets are judged.
    const mine = this.live.filter((t) => t.pass === this.currentPass);
    if (mine.every((t) => t.closed) && now > this.t0 + (this.currentPass + 1) * this.passDur - this.window) this.endPass(mine);
  }

  private close(t: LiveTarget) {
    t.closed = true;
    const mine = this.live.filter((x) => x.eventId === t.eventId && x.pass === t.pass);
    if (mine.every((x) => x.closed)) this.cb.onGrade(t.eventId, this.grade(mine));
  }

  private grade(ts: LiveTarget[]): Grade {
    const hits = ts.filter((t) => t.hit).length / ts.length;
    const checks = ts.filter((t) => t.chordOk !== null);
    const right = checks.length ? checks.filter((t) => t.chordOk).length / checks.length : 0;
    if (right >= 0.5 && hits >= 0.75) return 'good';
    if (right >= 0.5 || hits >= 0.5) return 'ok';
    return 'bad';
  }

  private handleOnset(o: Onset) {
    const t = o.time - this.latency;
    let best: LiveTarget | null = null;
    for (const x of this.live) {
      if (x.hit || x.closed) continue;
      const d = Math.abs(t - x.time);
      if (d <= this.window && (!best || d < Math.abs(t - best.time))) best = x;
    }
    if (!best) {
      if (t > this.t0 - this.window) this.extras++;
      return;
    }
    const target = best;
    target.hit = true;
    target.offset = t - target.time;
    if (target.kind === 'chuck') return;
    const timer = evalAfter(o, (before) => {
      this.timers.delete(timer);
      target.chordOk = judge(this.song, this.song.events[target.eventId], this.transpose, before).ok;
    });
    this.timers.add(timer);
  }

  private endPass(mine: LiveTarget[]) {
    const hits = mine.filter((t) => t.hit);
    const checks = mine.filter((t) => t.chordOk !== null);
    this.cb.onPassEnd({
      targets: mine.length,
      onTime: hits.length,
      chordChecks: checks.length,
      chordRight: checks.filter((t) => t.chordOk).length,
      meanOffsetMs: hits.length ? (hits.reduce((a, t) => a + t.offset, 0) / hits.length) * 1000 : 0,
      extras: this.extras,
    });
    this.extras = 0;
    this.live = this.live.filter((t) => t.pass !== this.currentPass);
    this.currentPass++;
    if (this.loop) this.addPass(this.currentPass + 1);
    else {
      this.stop();
      this.cb.onFinished();
    }
  }

  stop() {
    this.running = false;
    this.unsub?.();
    clearInterval(this.interval);
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}

import { isChord } from '../music/chords';
import { fretMidi } from '../music/theory';
import type { Line, NoteTarget, Section, Song, SongEvent, TabMark } from './model';

/*
 * Accepts, in one file, any mix of:
 *  - ChordPro: {title: ...}, {tempo: 92}, [C]inline [Am]chords, {start_of_chorus}, {comment: ...}
 *  - Chord-over-lyrics (what you copy from most tab sites), with [Verse]/[Chorus] headers
 *  - Bar lines:  | C | G | Am . F . |      ('.' or '/' = one beat, '%' = repeat bar)
 *  - ASCII tab:  A|--0--3--|  E|...  C|...  G|...
 * Extra directives: {tempo}, {time: 3/4}, {pattern: D-DU-UDU}, {note-length: 1/8}, {spotify: url}
 */

const DIRECTIVE_RE = /^\{\s*([\w-]+)\s*(?::\s*(.*?))?\s*\}$/;
const BRACKET_HEADER_RE = /^\[([^\]]+)\]\s*:?$/;
const WORD_HEADER_RE =
  /^(intro|verse|chorus|pre-?chorus|bridge|outro|interlude|solo|instrumental|refrain|hook|coda|ending|break|riff)\b[^a-z]*(\s*\d+)?\s*[:)]?\s*$/i;
const TAB_LINE_RE = /^\s*([AECGaecg])\s*[|:]?\s*[-|0-9hpbsrx/\\~()^.*]{4,}\s*$/;
const INLINE_CHORD_RE = /\[([^\]]+)\]/g;
const HAS_BRACKET_RE = /\[[^\]]+\]/;
// Tokens allowed on a chord line that aren't chords.
const CHORD_LINE_FILLER = /^(\||\|\||:\||\|:|\/|\.|-|%|x\d+|\(x?\d+x?\)|\d+x|n\.?c\.?|\(|\))$/i;

const STRING_INDEX: Record<string, number> = { G: 0, C: 1, E: 2, A: 3 };

export function normalizePattern(p: string | undefined | null): string | null {
  if (!p) return null;
  const s = p.toUpperCase().replace(/\s+/g, '').replace(/\./g, '-');
  if (!s || s === 'NONE' || !/^[DUX-]+$/.test(s)) return null;
  return s;
}

function chordTokens(line: string): { token: string; col: number }[] {
  const out: { token: string; col: number }[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push({ token: m[0], col: m.index });
  return out;
}

export function isChordLine(line: string): boolean {
  const toks = chordTokens(line);
  if (!toks.length) return false;
  let chords = 0;
  for (const { token } of toks) {
    const t = token.replace(/^\(|\)$/g, '');
    if (isChord(t)) chords++;
    else if (!CHORD_LINE_FILLER.test(token)) return false;
  }
  return chords > 0;
}

function parseFraction(s: string): number | null {
  const m = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(s);
  if (m) return Number(m[1]) / Number(m[2]);
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function parseSong(source: string): Song {
  const lines = source.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const song: Song = {
    title: '',
    artist: '',
    spotify: '',
    tempo: 90,
    beatsPerBar: 4,
    capo: 0,
    key: '',
    sections: [],
    events: [],
    totalBeats: 0,
    chords: [],
    warnings: [],
  };

  let beat = 0;
  let pattern: string | null = null;
  let noteLength: number | null = null; // in beats; null = derive from tab bars
  let section: Section | null = null;
  const chordSet = new Set<string>();

  const startSection = (name: string) => {
    // Reuse an empty untitled section rather than leaving it dangling.
    // (or the implicit 'Song' section that so far only holds comments).
    if (section && section.firstEvent === -1 && (section.lines.length === 0 || section.name === 'Song')) {
      section.name = name;
      return;
    }
    section = { name, lines: [], startBeat: beat, endBeat: beat, firstEvent: -1, lastEvent: -1 };
    song.sections.push(section);
  };
  const cur = (): Section => {
    if (!section) startSection('Song');
    return section!;
  };
  const pushLine = (l: Line) => cur().lines.push(l);

  const addChord = (chord: string, beats: number): number => {
    const s = cur();
    const ev: SongEvent = {
      kind: 'chord',
      id: song.events.length,
      chord,
      beat,
      beats,
      pattern,
      section: song.sections.indexOf(s),
    };
    song.events.push(ev);
    if (s.firstEvent === -1) s.firstEvent = ev.id;
    s.lastEvent = ev.id;
    beat += beats;
    if (!chordSet.has(chord)) {
      chordSet.add(chord);
      song.chords.push(chord);
    }
    return ev.id;
  };

  const addNotes = (notes: NoteTarget[], beats: number): number => {
    const s = cur();
    const ev: SongEvent = { kind: 'notes', id: song.events.length, notes, beat, beats, section: song.sections.indexOf(s) };
    song.events.push(ev);
    if (s.firstEvent === -1) s.firstEvent = ev.id;
    s.lastEvent = ev.id;
    beat += beats;
    return ev.id;
  };

  /** Chord line tokens → events. '/' or '.' tokens each count one beat for the preceding chord. */
  const chordLineEvents = (toks: { token: string; col: number }[]) => {
    const hasBeatMarks = toks.some((t) => t.token === '/' || t.token === '.');
    const result: { chord: string; col: number; eventId: number }[] = [];
    let i = 0;
    while (i < toks.length) {
      const t = toks[i].token.replace(/^\(|\)$/g, '');
      if (!isChord(t)) {
        i++;
        continue;
      }
      let beats = song.beatsPerBar;
      if (hasBeatMarks) {
        beats = 1;
        let j = i + 1;
        while (j < toks.length && (toks[j].token === '/' || toks[j].token === '.')) {
          beats++;
          j++;
        }
      }
      result.push({ chord: t, col: toks[i].col, eventId: addChord(t, beats) });
      i++;
    }
    return result;
  };

  const handleDirective = (name: string, value: string): boolean => {
    const n = name.toLowerCase();
    switch (n) {
      case 'title':
      case 't':
        song.title = value;
        return true;
      case 'artist':
      case 'subtitle':
      case 'st':
        song.artist = song.artist || value;
        return true;
      case 'spotify':
        song.spotify = value;
        return true;
      case 'key':
        song.key = value;
        return true;
      case 'tempo':
      case 'bpm': {
        const t = parseFloat(value);
        if (t > 20 && t < 400) song.tempo = t;
        return true;
      }
      case 'time': {
        const m = /^(\d+)\s*\/\s*(\d+)/.exec(value);
        if (m) song.beatsPerBar = Number(m[1]);
        return true;
      }
      case 'capo':
        song.capo = parseInt(value, 10) || 0;
        return true;
      case 'pattern':
      case 'strum':
        pattern = normalizePattern(value);
        if (value && !pattern && value.toLowerCase() !== 'none')
          song.warnings.push(`Couldn't read strum pattern "${value}" (use D, U, X and -).`);
        return true;
      case 'note-length':
      case 'notelength':
        noteLength = value ? (parseFraction(value) ?? 0.125) * 4 : null; // fraction of a whole note → beats
        return true;
      case 'section':
        startSection(value || 'Section');
        return true;
      case 'comment':
      case 'c':
      case 'ci':
      case 'comment_italic':
        pushLine({ kind: 'comment', text: value });
        return true;
    }
    const sm = /^(?:start_of_|so)(\w+)$/.exec(n);
    if (sm) {
      const kind = { c: 'Chorus', v: 'Verse', b: 'Bridge', t: 'Tab' }[sm[1]] ?? sm[1];
      startSection(value || kind.charAt(0).toUpperCase() + kind.slice(1));
      return true;
    }
    if (/^(?:end_of_|eo)\w+$/.test(n)) return true;
    return true; // ignore unknown directives
  };

  const parseTabBlock = (block: string[]) => {
    const labels: string[] = [];
    const bodies: string[] = [];
    const strIdx: number[] = [];
    for (const l of block) {
      const m = /^\s*([AECGaecg])\s*([|:]?)/.exec(l)!;
      labels.push(m[1].toUpperCase());
      strIdx.push(STRING_INDEX[m[1].toUpperCase()]);
      bodies.push(l.slice(m[0].length));
    }
    if (new Set(strIdx).size !== strIdx.length)
      song.warnings.push('A tab block has repeated string names — is it guitar tab? Expected A, E, C, G.');

    const width = Math.max(...bodies.map((b) => b.length));
    // Collect note onsets by column.
    const byCol = new Map<number, { string: number; fret: number; len: number }[]>();
    const barCols: number[] = [];
    for (let r = 0; r < bodies.length; r++) {
      const b = bodies[r];
      for (let c = 0; c < b.length; c++) {
        if (b[c] === '|' && r === 0) barCols.push(c);
        if (/\d/.test(b[c]) && (c === 0 || !/\d/.test(b[c - 1]))) {
          let len = 1;
          if (c + 1 < b.length && /\d/.test(b[c + 1]) && Number(b.slice(c, c + 2)) <= 24) len = 2;
          const fret = Number(b.slice(c, c + len));
          if (!byCol.has(c)) byCol.set(c, []);
          byCol.get(c)!.push({ string: strIdx[r], fret, len });
        }
      }
    }
    const cols = [...byCol.keys()].sort((a, b) => a - b);
    // Durations: explicit note length, otherwise split each bar evenly, otherwise eighths.
    const durations = new Map<number, number>();
    if (noteLength !== null || barCols.length === 0) {
      for (const c of cols) durations.set(c, noteLength ?? 0.5);
    } else {
      // The label's own '|' was stripped, so the first bar starts at column -1.
      const edges = [-1, ...barCols, width + 1];
      for (let k = 0; k < edges.length - 1; k++) {
        const inBar = cols.filter((c) => c > edges[k] && c < edges[k + 1]);
        for (const c of inBar) durations.set(c, song.beatsPerBar / inBar.length);
      }
    }
    const marks: TabMark[] = [];
    for (const c of cols) {
      const notes = byCol.get(c)!;
      const id = addNotes(
        notes.map((n) => ({ string: n.string, fret: n.fret, midi: fretMidi(n.string, n.fret) })),
        durations.get(c) ?? 0.5,
      );
      for (const n of notes) {
        const row = strIdx.indexOf(n.string);
        marks.push({ string: row, col: c, len: n.len, eventId: id });
      }
    }
    pushLine({ kind: 'tab', labels, strings: bodies, marks });
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].replace(/\s+$/, '');
    const trimmed = raw.trim();
    if (!trimmed) {
      const s = section as Section | null;
      if (s && s.lines.length && s.lines[s.lines.length - 1].kind !== 'spacer') pushLine({ kind: 'spacer' });
      continue;
    }

    const dm = DIRECTIVE_RE.exec(trimmed);
    if (dm) {
      handleDirective(dm[1], dm[2] ?? '');
      continue;
    }

    // Plain-text metadata lines that tab sites include.
    const capo = /^capo\s*[:\-]?\s*(?:on\s+)?(\d+)/i.exec(trimmed);
    if (capo) {
      song.capo = Number(capo[1]);
      pushLine({ kind: 'comment', text: trimmed });
      continue;
    }
    if (/^(capo\s*[:\-]?\s*(no|none)|tuning\s*:|key\s*:|tempo\s*:|bpm\s*:)/i.test(trimmed)) {
      const t = /^(?:tempo|bpm)\s*:\s*(\d+)/i.exec(trimmed);
      if (t) song.tempo = Number(t[1]);
      pushLine({ kind: 'comment', text: trimmed });
      continue;
    }

    const hm = BRACKET_HEADER_RE.exec(trimmed);
    if (hm && !isChord(hm[1])) {
      startSection(hm[1].trim());
      continue;
    }
    if (WORD_HEADER_RE.test(trimmed) && !isChordLine(trimmed)) {
      startSection(trimmed.replace(/[:\s]+$/, ''));
      continue;
    }

    if (TAB_LINE_RE.test(raw)) {
      const block = [raw];
      while (block.length < 6 && i + 1 < lines.length && TAB_LINE_RE.test(lines[i + 1])) block.push(lines[++i]);
      if (block.length >= 3) {
        parseTabBlock(block);
        continue;
      }
      i -= block.length - 1; // not really tab; fall through as text
    }

    if (/^\s*[|:]?\|/.test(raw) && /\|\s*$/.test(raw) && isChordLine(raw.replace(/\|/g, ' '))) {
      // Bar line: | C | G . Am . | % |
      const barTexts = raw
        .trim()
        .replace(/^\|:?|:?\|$/g, '')
        .split(/:?\|+:?/);
      const bars: { chord: string | null; eventId: number | null; beats: number }[][] = [];
      let prev: string[] = [];
      for (const bt of barTexts) {
        let toks = bt.trim().split(/\s+/).filter(Boolean);
        if (toks.length === 1 && toks[0] === '%') toks = prev;
        if (toks.length === 0) {
          // Empty bar: carry the last chord.
          const last = [...song.events].reverse().find((e) => e.kind === 'chord');
          toks = last && last.kind === 'chord' ? [last.chord] : [];
        }
        const hasBeatMarks = toks.some((t) => t === '.' || t === '/');
        const chordIdx = toks.map((t, k) => (isChord(t) ? k : -1)).filter((k) => k >= 0);
        const bar: { chord: string | null; eventId: number | null; beats: number }[] = [];
        chordIdx.forEach((k, n) => {
          let beats: number;
          if (hasBeatMarks) {
            const next = n + 1 < chordIdx.length ? chordIdx[n + 1] : toks.length;
            beats = next - k;
            if (n === chordIdx.length - 1) {
              const used = chordIdx[chordIdx.length - 1] - chordIdx[0] + beats;
              if (used < song.beatsPerBar) beats += song.beatsPerBar - used;
            }
          } else {
            beats = song.beatsPerBar / chordIdx.length;
          }
          bar.push({ chord: toks[k], eventId: addChord(toks[k], beats), beats });
        });
        prev = toks;
        bars.push(bar);
      }
      pushLine({ kind: 'bars', bars });
      continue;
    }

    if (isChordLine(raw)) {
      const toks = chordTokens(raw);
      const next = lines[i + 1]?.replace(/\t/g, '    ').replace(/\s+$/, '') ?? '';
      const nextIsLyric =
        next.trim() !== '' &&
        !isChordLine(next) &&
        !DIRECTIVE_RE.test(next.trim()) &&
        !BRACKET_HEADER_RE.test(next.trim()) &&
        !TAB_LINE_RE.test(next) &&
        !WORD_HEADER_RE.test(next.trim()) &&
        !HAS_BRACKET_RE.test(next);
      const evs = chordLineEvents(toks);
      if (nextIsLyric) {
        i++;
        const segments = [];
        const firstCol = evs.length ? evs[0].col : next.length;
        if (firstCol > 0 && next.slice(0, firstCol).trim())
          segments.push({ chord: null, text: next.slice(0, firstCol), eventId: null });
        evs.forEach((e, k) => {
          const end = k + 1 < evs.length ? evs[k + 1].col : Math.max(next.length, e.col);
          segments.push({ chord: e.chord, text: next.slice(e.col, end), eventId: e.eventId });
        });
        if (!evs.length) segments.push({ chord: null, text: next, eventId: null });
        pushLine({ kind: 'lyric', segments });
      } else {
        pushLine({
          kind: 'lyric',
          segments: evs.map((e) => ({ chord: e.chord, text: '', eventId: e.eventId })),
        });
      }
      continue;
    }

    // ChordPro inline chords.
    const inline = [...raw.matchAll(INLINE_CHORD_RE)].filter((m) => isChord(m[1]));
    if (inline.length) {
      const segments = [];
      let pos = 0;
      let pending: { chord: string | null; eventId: number | null } = { chord: null, eventId: null };
      for (const m of inline) {
        const text = raw.slice(pos, m.index);
        if (text || pending.chord) segments.push({ ...pending, text });
        pending = { chord: m[1], eventId: addChord(m[1], song.beatsPerBar) };
        pos = m.index! + m[0].length;
      }
      segments.push({ ...pending, text: raw.slice(pos) });
      pushLine({ kind: 'lyric', segments });
      continue;
    }

    pushLine({ kind: 'lyric', segments: [{ chord: null, text: raw, eventId: null }] });
  }

  // Close out sections.
  for (let k = 0; k < song.sections.length; k++) {
    const s = song.sections[k];
    while (s.lines.length && s.lines[s.lines.length - 1].kind === 'spacer') s.lines.pop();
    s.endBeat = k + 1 < song.sections.length ? song.sections[k + 1].startBeat : beat;
  }
  song.totalBeats = beat;
  if (!song.events.length) song.warnings.push('No chords or tab found. Check the format help in Settings.');
  return song;
}

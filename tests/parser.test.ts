import { describe, expect, it } from 'vitest';
import { parseSong, isChordLine, normalizePattern } from '../src/song/parser';
import { chordShape, parseChord, transposeChord } from '../src/music/chords';

describe('chords', () => {
  it('parses names and aliases', () => {
    expect(parseChord('Am7')?.pcs).toEqual([9, 0, 4, 7]);
    expect(parseChord('Bb')?.root).toBe(10);
    expect(parseChord('C/G')?.bass).toBe(7);
    expect(parseChord('F#m')?.pcs).toEqual([6, 9, 1]);
    expect(parseChord('Hello')).toBeNull();
    expect(parseChord('Am7b5x')).toBeNull();
  });
  it('knows common high-G shapes and generates the rest', () => {
    expect(chordShape('C')).toEqual([0, 0, 0, 3]);
    expect(chordShape('Bb')).toEqual([3, 2, 1, 1]);
    expect(chordShape('A#')).toEqual([3, 2, 1, 1]);
    const s = chordShape('Ebmaj7');
    expect(s).not.toBeNull();
  });
  it('transposes', () => {
    expect(transposeChord('Am7', 2)).toBe('Bm7');
    expect(transposeChord('Bb/D', 2)).toBe('C/E');
  });
});

describe('chord line detection', () => {
  it('distinguishes chords from lyrics', () => {
    expect(isChordLine('C        Am     F   G')).toBe(true);
    expect(isChordLine('C / / / G / / /')).toBe(true);
    expect(isChordLine('A man walked in')).toBe(false);
    expect(isChordLine('  Am  G  (x2)')).toBe(true);
  });
  it('normalizes strum patterns', () => {
    expect(normalizePattern('d-du-udu')).toBe('D-DU-UDU');
    expect(normalizePattern('D . D U')).toBe('D-DU');
    expect(normalizePattern('banana')).toBeNull();
  });
});

describe('parseSong', () => {
  it('reads chord-over-lyrics copied from a tab site', () => {
    const song = parseSong(
      ['[Verse 1]', 'C              Am', 'Some words here and more words', '', '[Chorus]', 'F       G', 'Sing it out loud'].join('\n'),
    );
    expect(song.sections.map((s) => s.name)).toEqual(['Verse 1', 'Chorus']);
    expect(song.events.map((e) => (e.kind === 'chord' ? e.chord : '?'))).toEqual(['C', 'Am', 'F', 'G']);
    const line = song.sections[0].lines[0];
    expect(line.kind).toBe('lyric');
    if (line.kind === 'lyric') {
      expect(line.segments[0]).toMatchObject({ chord: 'C', text: 'Some words here' });
      expect(line.segments[1].chord).toBe('Am');
    }
    expect(song.events[1].beat).toBe(4); // one bar per chord by default
  });

  it('reads ChordPro with directives', () => {
    const song = parseSong(
      ['{title: Demo}', '{artist: Me}', '{tempo: 120}', '{time: 3/4}', '{pattern: D-DU-U}', '{soc}', '[G]Hello [D]there', '{eoc}'].join('\n'),
    );
    expect(song.title).toBe('Demo');
    expect(song.tempo).toBe(120);
    expect(song.beatsPerBar).toBe(3);
    expect(song.sections[0].name).toBe('Chorus');
    expect(song.events).toHaveLength(2);
    expect(song.events[0]).toMatchObject({ chord: 'G', beats: 3, pattern: 'D-DU-U' });
  });

  it('reads bar notation with beat dots and repeats', () => {
    const song = parseSong('| C | G . Am . | % | F C |');
    const ev = song.events.map((e) => (e.kind === 'chord' ? `${e.chord}:${e.beats}` : ''));
    expect(ev).toEqual(['C:4', 'G:2', 'Am:2', 'G:2', 'Am:2', 'F:2', 'C:2']);
    expect(song.totalBeats).toBe(16);
  });

  it('reads slash rhythm chord lines', () => {
    const song = parseSong('C / / / G / Am /');
    expect(song.events.map((e) => e.beats)).toEqual([4, 2, 2]);
  });

  it('reads ASCII ukulele tab', () => {
    const song = parseSong(
      ['{note-length: 1/8}', 'A|-----0-----|', 'E|---0---0---|', 'C|-0-------10|', 'G|-----------|'].join('\n'),
    );
    expect(song.events).toHaveLength(5);
    const first = song.events[0];
    expect(first.kind).toBe('notes');
    if (first.kind === 'notes') expect(first.notes[0]).toMatchObject({ string: 1, fret: 0, midi: 60 });
    const last = song.events[4];
    if (last.kind === 'notes') expect(last.notes[0]).toMatchObject({ string: 1, fret: 10, midi: 70 });
    expect(song.events.every((e) => e.beats === 0.5)).toBe(true);
  });

  it('splits tab bars evenly when no note length is given', () => {
    const song = parseSong(['A|--0--0--|--3--|', 'E|--------|-----|', 'C|--------|-----|', 'G|--------|-----|'].join('\n'));
    expect(song.events.map((e) => e.beats)).toEqual([2, 2, 4]);
  });

  it('treats lyric-only songs with no chords as a warning', () => {
    expect(parseSong('just words').warnings.length).toBe(1);
  });
});

import { DEMO_SONGS } from '../src/song/demos';
describe('demo songs', () => {
  it('parse cleanly', () => {
    const [letItBe, picking] = DEMO_SONGS.map(parseSong);
    expect(letItBe.warnings).toEqual([]);
    expect(letItBe.sections.map((s) => s.name)).toEqual(['Intro', 'Verse', 'Chorus']);
    expect(letItBe.totalBeats).toBe(4 * 4 * 8);
    expect(picking.warnings).toEqual([]);
    expect(picking.sections).toHaveLength(3);
    expect(picking.events.filter((e) => e.kind === 'notes')).toHaveLength(32);
    expect(picking.events.at(-1)).toMatchObject({ kind: 'chord', chord: 'G7', pattern: 'D-DU-UDU' });
  });
});

describe('tab-site metadata lines', () => {
  it('reads capo and tempo text lines', () => {
    const s = parseSong('Capo: 2nd fret\nTempo: 104\n[Intro]\nC  G');
    expect(s.capo).toBe(2);
    expect(s.tempo).toBe(104);
    expect(s.events).toHaveLength(2);
  });
});

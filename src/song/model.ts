export interface NoteTarget {
  string: number; // 0..3 = G C E A
  fret: number;
  midi: number;
}

interface EventBase {
  id: number;
  beat: number; // start, in beats from song start
  beats: number; // duration
  section: number;
}

export interface ChordEvent extends EventBase {
  kind: 'chord';
  chord: string;
  pattern: string | null;
}

export interface NotesEvent extends EventBase {
  kind: 'notes';
  notes: NoteTarget[];
}

export type SongEvent = ChordEvent | NotesEvent;

export interface LyricSegment {
  chord: string | null;
  text: string;
  eventId: number | null;
}

export interface TabMark {
  string: number;
  col: number;
  len: number;
  eventId: number;
}

export type Line =
  | { kind: 'lyric'; segments: LyricSegment[] }
  | { kind: 'bars'; bars: { chord: string | null; eventId: number | null; beats: number }[][] }
  | { kind: 'tab'; labels: string[]; strings: string[]; marks: TabMark[] }
  | { kind: 'comment'; text: string }
  | { kind: 'spacer' };

export interface Section {
  name: string;
  lines: Line[];
  startBeat: number;
  endBeat: number;
  firstEvent: number; // index into events, or -1 if none
  lastEvent: number;
}

export interface Song {
  title: string;
  artist: string;
  spotify: string;
  tempo: number;
  beatsPerBar: number;
  capo: number;
  key: string;
  sections: Section[];
  events: SongEvent[];
  totalBeats: number;
  chords: string[]; // distinct chord names, in order of first appearance
  warnings: string[];
}

/** A stored song: the source text is the truth; everything else is parsed from it. */
export interface SongRecord {
  id: string;
  source: string;
  title: string;
  artist: string;
  createdAt: number;
  updatedAt: number;
}

import { chordShape, transposeChord } from './music/chords';
import { STRING_NAMES } from './music/theory';
import { settings } from './settings';
import type { Line, Section, Song } from './song/model';

export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function $(root: ParentNode, sel: string): HTMLElement {
  const el = root.querySelector(sel);
  if (!el) throw new Error(`missing ${sel}`);
  return el as HTMLElement;
}

/** SVG chord box: strings vertical (G C E A left→right, or mirrored for left-handed). */
export function chordDiagram(name: string, size: 'lg' | 'md' | 'sm' = 'md'): string {
  const shape = chordShape(name);
  const w = 100, h = 128;
  const strings = settings.get().leftHanded ? [3, 2, 1, 0] : [0, 1, 2, 3];
  const x0 = 20, dx = 20, y0 = 30, dy = 22, frets = 4;
  let svg = `<svg class="diagram ${size}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(name)} chord">`;
  if (!shape) return svg + `<text x="50" y="70" text-anchor="middle" class="d-text">?</text></svg>`;
  const fretted = shape.filter((f) => f > 0);
  const maxF = Math.max(0, ...fretted);
  const base = maxF > frets ? Math.min(...fretted) : 1;
  // Grid
  for (let i = 0; i <= frets; i++)
    svg += `<line x1="${x0}" x2="${x0 + 3 * dx}" y1="${y0 + i * dy}" y2="${y0 + i * dy}" class="${i === 0 && base === 1 ? 'd-nut' : 'd-fret'}"/>`;
  strings.forEach((_, col) => (svg += `<line x1="${x0 + col * dx}" x2="${x0 + col * dx}" y1="${y0}" y2="${y0 + frets * dy}" class="d-string"/>`));
  if (base > 1) svg += `<text x="${x0 + 3 * dx + 8}" y="${y0 + dy * 0.7}" class="d-base">${base}fr</text>`;
  strings.forEach((s, col) => {
    const f = shape[s];
    const x = x0 + col * dx;
    if (f === 0) svg += `<circle cx="${x}" cy="${y0 - 10}" r="4.5" class="d-open"/>`;
    else svg += `<circle cx="${x}" cy="${y0 + (f - base + 0.5) * dy}" r="7.5" class="d-dot"/>`;
    svg += `<text x="${x}" y="${h - 4}" text-anchor="middle" class="d-sname">${STRING_NAMES[s]}</text>`;
  });
  return svg + '</svg>';
}

export function patternHtml(pattern: string, active = -1): string {
  return `<span class="pattern">${[...pattern]
    .map((c, i) => {
      const sym = c === 'D' ? '↓' : c === 'U' ? '↑' : c === 'X' ? '✕' : '·';
      return `<span class="slot${i === active ? ' on' : ''}${i % 2 === 0 ? ' beat' : ''}">${sym}</span>`;
    })
    .join('')}</span>`;
}

function lineHtml(line: Line, tr: (c: string) => string): string {
  switch (line.kind) {
    case 'spacer':
      return '<div class="spacer"></div>';
    case 'comment':
      return `<div class="comment">${esc(line.text)}</div>`;
    case 'lyric': {
      const segs = line.segments
        .map((s) => {
          const chord = s.chord
            ? `<span class="chord ev" data-ev="${s.eventId}">${esc(tr(s.chord))}</span>`
            : '<span class="chord">&nbsp;</span>';
          return `<span class="lseg">${chord}<span class="lyr">${esc(s.text) || '&nbsp;'}</span></span>`;
        })
        .join('');
      return `<div class="line lyric">${segs}</div>`;
    }
    case 'bars':
      return `<div class="line bars">${line.bars
        .map(
          (b) =>
            `<span class="bar">${b
              .map((it) => `<span class="chord ev" data-ev="${it.eventId}" style="flex:${it.beats}">${esc(tr(it.chord ?? ''))}</span>`)
              .join('')}</span>`,
        )
        .join('')}</div>`;
    case 'tab': {
      const rows = line.strings.map((body, r) => {
        const marks = line.marks.filter((m) => m.string === r).sort((a, b) => a.col - b.col);
        let out = '';
        let pos = 0;
        for (const m of marks) {
          out += esc(body.slice(pos, m.col));
          out += `<span class="ev note" data-ev="${m.eventId}">${esc(body.slice(m.col, m.col + m.len))}</span>`;
          pos = m.col + m.len;
        }
        out += esc(body.slice(pos));
        return `<span class="tab-label">${line.labels[r]}|</span>${out}`;
      });
      return `<pre class="line tab">${rows.join('\n')}</pre>`;
    }
  }
}

export function sectionPattern(song: Song, sec: Section): string | null {
  if (sec.firstEvent < 0) return null;
  for (let i = sec.firstEvent; i <= sec.lastEvent; i++) {
    const e = song.events[i];
    if (e.kind === 'chord') return e.pattern;
  }
  return null;
}

/** Render the whole song sheet. Elements with data-ev map to song.events ids. */
export function sheetHtml(song: Song, transpose = 0): string {
  const tr = (c: string) => transposeChord(c, transpose);
  return song.sections
    .map((sec, i) => {
      const p = sectionPattern(song, sec);
      return `<section class="sec" data-section="${i}">
        <h3>${esc(sec.name)}${p ? ' ' + patternHtml(p) : ''}</h3>
        ${sec.lines.map((l) => lineHtml(l, tr)).join('')}
      </section>`;
    })
    .join('');
}

export function toast(msg: string) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

/** Keep the screen awake while practising (tablets love to dim). */
let wakeLock: { release(): Promise<void> } | null = null;
export async function keepAwake(on: boolean) {
  try {
    if (on && !wakeLock && 'wakeLock' in navigator)
      wakeLock = await (navigator as unknown as { wakeLock: { request(t: string): Promise<{ release(): Promise<void> }> } }).wakeLock.request('screen');
    if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    /* not supported / denied: fine */
  }
}

export function spotifyUrl(song: { spotify: string; title: string; artist: string }) {
  return song.spotify || `https://open.spotify.com/search/${encodeURIComponent(`${song.title} ${song.artist}`.trim())}`;
}

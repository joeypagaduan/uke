import { audio } from '../audio/engine';
import { chordShape, isChord, libraryChords, shapeMidis } from '../music/chords';
import { parseSong } from '../song/parser';
import { songs } from '../song/storage';
import { $, chordDiagram, esc } from '../ui';

export function chordsView(root: HTMLElement) {
  const yours = [...new Set(songs.all().flatMap((r) => parseSong(r.source).chords))];
  const card = (c: string) => `<button class="chord-card" data-chord="${esc(c)}">${chordDiagram(c, 'md')}<span>${esc(c)}</span></button>`;
  root.innerHTML = `
    <header class="page-head"><h1>Chords</h1></header>
    <input id="q" class="search" placeholder="Look up any chord: Ebmaj7, F#m7, Bb…" autocapitalize="off" autocomplete="off">
    <div id="lookup" class="chord-grid"></div>
    ${yours.length ? `<h2>In your songs</h2><div class="chord-grid">${yours.map(card).join('')}</div>` : ''}
    <h2>Library</h2>
    <div class="chord-grid">${libraryChords().map(card).join('')}</div>`;

  root.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.chord-card');
    const shape = el && chordShape(el.dataset.chord!);
    if (shape) audio.strum(shapeMidis(shape));
  });
  $(root, '#q').addEventListener('input', (e) => {
    const v = (e.target as HTMLInputElement).value.trim();
    const name = v.charAt(0).toUpperCase() + v.slice(1);
    $(root, '#lookup').innerHTML = name && isChord(name) ? card(name) : name ? '<p class="hint">Not a chord name I know.</p>' : '';
  });
}

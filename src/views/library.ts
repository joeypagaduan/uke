import { songs } from '../song/storage';
import { parseSong } from '../song/parser';
import { esc } from '../ui';

export function libraryView(root: HTMLElement) {
  const list = songs.all();
  root.innerHTML = `
    <header class="page-head">
      <h1>Songs</h1>
      <a class="btn primary" href="#/import">+ Import</a>
    </header>
    <p class="hint">Find a song in <a href="#/settings/find">Settings → Find songs</a>, copy the chords, then Import.</p>
    <ul class="song-list">
      ${list
        .map((r) => {
          const s = parseSong(r.source);
          const chords = s.chords.slice(0, 8);
          const hasTab = s.events.some((e) => e.kind === 'notes');
          return `<li><a href="#/song/${r.id}">
            <div class="song-title">${esc(r.title)}</div>
            <div class="song-meta">${esc(r.artist || '')}${r.artist ? ' · ' : ''}${s.tempo} bpm${hasTab ? ' · tab' : ''}</div>
            <div class="chips">${chords.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}${s.chords.length > 8 ? '<span class="chip">…</span>' : ''}</div>
          </a></li>`;
        })
        .join('')}
    </ul>
    ${list.length ? '' : '<p class="empty">No songs yet. Import one!</p>'}
  `;
}

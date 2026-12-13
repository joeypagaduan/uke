import { parseSong } from '../song/parser';
import { songs } from '../song/storage';
import { $, chordDiagram, esc, sheetHtml, toast } from '../ui';

const HEADER_KEYS: Record<string, keyof Fields> = {
  title: 'title', t: 'title', artist: 'artist', subtitle: 'artist', st: 'artist',
  spotify: 'spotify', tempo: 'tempo', bpm: 'tempo', time: 'time', pattern: 'pattern', strum: 'pattern',
};

interface Fields {
  title: string;
  artist: string;
  spotify: string;
  tempo: string;
  time: string;
  pattern: string;
}

/** Pull the leading header directives out into form fields; the rest stays as the body. */
function splitHeader(source: string): { fields: Fields; body: string } {
  const fields: Fields = { title: '', artist: '', spotify: '', tempo: '', time: '', pattern: '' };
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  const kept: string[] = [];
  for (; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    const m = /^\{\s*([\w-]+)\s*(?::\s*(.*?))?\s*\}$/.exec(t);
    if (!m) break;
    const key = HEADER_KEYS[m[1].toLowerCase()];
    if (key && !fields[key]) fields[key] = m[2] ?? '';
    else kept.push(lines[i]);
  }
  return { fields, body: [...kept, ...lines.slice(i)].join('\n').trim() };
}

function compose(f: Fields, body: string): string {
  const head = [
    f.title && `{title: ${f.title}}`,
    f.artist && `{artist: ${f.artist}}`,
    f.spotify && `{spotify: ${f.spotify}}`,
    f.tempo && `{tempo: ${f.tempo}}`,
    f.time && f.time !== '4/4' && `{time: ${f.time}}`,
    f.pattern && `{pattern: ${f.pattern}}`,
  ].filter(Boolean);
  return [...head, '', body].join('\n').trim() + '\n';
}

export function importView(root: HTMLElement, params: string[]) {
  const id = params[0];
  const existing = id ? songs.get(id) : null;
  const { fields, body } = splitHeader(existing?.source ?? '');

  root.innerHTML = `
    <header class="page-head">
      <a class="btn ghost" href="${existing ? `#/song/${existing.id}` : '#/'}">← Back</a>
      <h1>${existing ? 'Edit' : 'Import'}</h1>
      <button class="btn primary" id="save">Save</button>
    </header>
    ${existing ? '' : `<p class="hint">Copy chords + lyrics from a tab site (<a href="#/settings/find">Find songs</a>) and paste below, or open a .txt / .cho file.</p>`}
    <div class="form-grid">
      <label>Title<input id="f-title" value="${esc(fields.title)}" placeholder="Beige"></label>
      <label>Artist<input id="f-artist" value="${esc(fields.artist)}" placeholder="Yoke Lore"></label>
      <label class="wide">Spotify link <small>(optional — Share → Copy link in Spotify)</small><input id="f-spotify" value="${esc(fields.spotify)}" placeholder="https://open.spotify.com/track/…"></label>
      <label>Tempo (bpm)<input id="f-tempo" type="number" min="30" max="300" value="${esc(fields.tempo)}" placeholder="90"></label>
      <label>Time<select id="f-time">${['4/4', '3/4', '6/8', '2/4'].map((t) => `<option ${t === (fields.time || '4/4') ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <label class="wide">Strum pattern <small>(D down, U up, X chuck, - rest; 8 slots = eighth notes)</small>
        <input id="f-pattern" value="${esc(fields.pattern)}" placeholder="D-DU-UDU" list="patterns" autocapitalize="characters">
        <datalist id="patterns"><option value="D-DU-UDU">Island strum</option><option value="D-D-D-D-">Downs on the beat</option><option value="D-DUD-DU"></option><option value="DXDXDXDX">Chuck strum</option><option value="D--UD-DU"></option><option value="D-DUDUDU"></option><option value="none">One strum per chord</option></datalist>
      </label>
    </div>
    <div class="row">
      <label class="btn ghost file-btn">Open file…<input type="file" id="file" accept=".txt,.cho,.chopro,.crd,.pro,.chordpro,text/plain" hidden></label>
      <a class="btn ghost" href="#/settings/format">Format help</a>
      ${existing ? '<button class="btn danger" id="delete">Delete song</button>' : ''}
    </div>
    <textarea id="src" spellcheck="false" placeholder="[Verse]\nC              Am\nLyrics go here...\n\n| F | G | C . Am . |">${esc(body)}</textarea>
    <h2>Preview</h2>
    <div id="summary" class="summary-box"></div>
    <div id="preview" class="sheet preview"></div>
  `;

  const src = $(root, '#src') as HTMLTextAreaElement;
  const get = (sel: string) => ($(root, sel) as HTMLInputElement).value.trim();
  const current = () =>
    compose(
      { title: get('#f-title'), artist: get('#f-artist'), spotify: get('#f-spotify'), tempo: get('#f-tempo'), time: get('#f-time'), pattern: get('#f-pattern') },
      src.value,
    );

  let pending = 0;
  const refresh = () => {
    const song = parseSong(current());
    const tabCount = song.events.filter((e) => e.kind === 'notes').length;
    $(root, '#summary').innerHTML = `
      <div><b>${song.sections.length}</b> sections · <b>${song.events.length - tabCount}</b> chord changes · <b>${tabCount}</b> tab notes · ${song.tempo} bpm${song.capo ? ` · capo ${song.capo}` : ''}</div>
      <div class="mini-diagrams">${song.chords.map((c) => `<figure>${chordDiagram(c, 'sm')}<figcaption>${esc(c)}</figcaption></figure>`).join('')}</div>
      ${song.warnings.map((w) => `<div class="warn">⚠ ${esc(w)}</div>`).join('')}`;
    $(root, '#preview').innerHTML = sheetHtml(song);
  };
  const schedule = () => {
    clearTimeout(pending);
    pending = window.setTimeout(refresh, 250);
  };
  root.querySelectorAll('input, select, textarea').forEach((el) => el.addEventListener('input', schedule));

  ($(root, '#file') as HTMLInputElement).addEventListener('change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const text = await file.text();
    const split = splitHeader(text);
    src.value = split.body;
    const set = (sel: string, v: string) => v && (($(root, sel) as HTMLInputElement).value = v);
    set('#f-title', split.fields.title || file.name.replace(/\.[^.]+$/, ''));
    set('#f-artist', split.fields.artist);
    set('#f-spotify', split.fields.spotify);
    set('#f-tempo', split.fields.tempo);
    set('#f-pattern', split.fields.pattern);
    refresh();
  });

  $(root, '#save').addEventListener('click', () => {
    const source = current();
    const song = parseSong(source);
    if (!song.title) return toast('Give the song a title first');
    if (!song.events.length) return toast('No chords or tab found yet');
    const newId = songs.put(source, existing?.id);
    location.hash = `#/song/${newId}`;
  });

  root.querySelector('#delete')?.addEventListener('click', () => {
    if (!existing || !confirm(`Delete "${existing.title}"?`)) return;
    songs.remove(existing.id);
    location.hash = '#/';
  });

  refresh();
}

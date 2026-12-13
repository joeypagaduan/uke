import { audio } from '../audio/engine';
import { settings } from '../settings';
import { songs } from '../song/storage';
import { $, esc, toast } from '../ui';

interface Site {
  name: string;
  home: string;
  search: (q: string) => string;
  note: string;
}

const google = (site: string) => (q: string) => `https://www.google.com/search?q=${encodeURIComponent(`site:${site} ${q}`)}`;

const SITES: Site[] = [
  {
    name: 'Ultimate Guitar',
    home: 'https://www.ultimate-guitar.com/',
    search: (q) => `https://www.ultimate-guitar.com/search.php?search_type=title&value=${encodeURIComponent(q)}`,
    note: 'Biggest library. Pick results marked "Ukulele" (or plain "Chords" — chords are the same on any instrument).',
  },
  { name: 'UkuTabs', home: 'https://ukutabs.com/', search: (q) => `https://ukutabs.com/?s=${encodeURIComponent(q)}`, note: 'Ukulele-only, clean chord sheets, often lists the strum pattern.' },
  { name: 'Ukulele-Tabs.com', home: 'https://www.ukulele-tabs.com/', search: google('ukulele-tabs.com'), note: 'Big ukulele chord and tab archive.' },
  { name: 'Doctor Uke', home: 'https://www.doctoruke.com/', search: google('doctoruke.com'), note: 'Classic songbook: chord sheets with audio.' },
  { name: 'Ukulele Underground', home: 'https://ukuleleunderground.com/', search: google('ukuleleunderground.com'), note: 'Lessons and fingerpicking arrangements.' },
  {
    name: 'Search the web',
    home: 'https://www.google.com/search?q=ukulele+chords',
    search: (q) => `https://www.google.com/search?q=${encodeURIComponent(`${q} ukulele chords`)}`,
    note: 'Anything else — blogs, songbooks, PDFs.',
  },
];

const FORMAT_HELP = `{title: Song name}        {artist: Who}
{tempo: 92}               {time: 3/4}     {capo: 2}
{spotify: https://open.spotify.com/track/…}
{pattern: D-DU-UDU}       ← strum pattern, applies until changed
                            D down · U up · X chuck · - rest
                            8 slots = eighth notes, 4 = quarters
{pattern: none}           ← just one strum per chord

[Chorus]  or  {section: Chorus}   ← new section

Chords over lyrics (what tab sites give you):
C              Am
Lyrics go under the chords
  → each chord lasts one bar unless you say otherwise

Bars, for exact timing:
| C | G . Am . | F C | % |
  → '.' or '/' = one beat · two chords in a bar split it · % = repeat bar

ChordPro inline:  [C]Lyrics [Am]with chords

Fingerpicking tab (strings A E C G, top to bottom):
{note-length: 1/8}        ← each note an eighth (optional:
A|-------3-------|           without it, notes split each bar evenly)
E|-----0---0-----|
C|---0-------0---|
G|-0-----------0-|`;

export function settingsView(root: HTMLElement, params: string[]) {
  const s = settings.get();
  root.innerHTML = `
    <header class="page-head"><h1>Settings</h1></header>

    <section class="card" id="find">
      <h2>Find songs</h2>
      <p class="hint">Search a site, copy the chords + lyrics text, then come back and <a href="#/import">Import</a> it (paste). Chord sheets for guitar work too — just use the chord names.</p>
      <input id="q" class="search" placeholder="Song or artist, e.g. Beige Yoke Lore" enterkeyhint="search">
      <div class="site-list">
        ${SITES.map(
          (site, i) => `<a class="site" data-i="${i}" href="${site.home}" target="_blank" rel="noopener">
            <b>${esc(site.name)}</b><small>${esc(site.note)}</small><span class="go">↗</span></a>`,
        ).join('')}
      </div>
      <a class="btn primary" href="#/import">+ Import a song</a>
    </section>

    <section class="card">
      <h2>Microphone & timing</h2>
      <p class="hint">Calibration measures your device's audio delay so Play-along timing is fair. Use the same setup you practise with (headphones or not).</p>
      <div class="row"><button class="btn primary" id="calibrate">Calibrate</button><span id="lat">${latText()}</span><button class="btn ghost" id="lat-reset">Reset</button></div>
      <div id="cal-status" class="feedback"></div>
      <label class="ctl">Strum detection sensitivity <span id="sens-val">${s.sensitivity}</span>
        <input type="range" id="sens" min="1" max="10" step="1" value="${s.sensitivity}">
      </label>
      <div class="meter"><div id="level"></div><span id="onset-dot"></span></div>
      <p class="hint">Strum: the dot should blink once per strum. Blinks on its own → lower it. Misses strums → raise it.</p>
      <label class="ctl">Chord checking
        <select id="strict">${['easy', 'normal', 'strict'].map((v) => `<option ${v === s.strictness ? 'selected' : ''}>${v}</option>`).join('')}</select>
      </label>
      <label class="ctl check"><input type="checkbox" id="click" ${s.clickSound ? 'checked' : ''}> Metronome click in Play-along <small>(best with headphones — the mic can hear the click)</small></label>
      <label class="ctl check"><input type="checkbox" id="lefty" ${s.leftHanded ? 'checked' : ''}> Left-handed chord diagrams</label>
    </section>

    <section class="card" id="format">
      <h2>Song format</h2>
      <pre class="format-help">${esc(FORMAT_HELP)}</pre>
    </section>

    <section class="card">
      <h2>Backup</h2>
      <p class="hint">Songs live on this device only. Export to move them to another device.</p>
      <div class="row">
        <button class="btn ghost" id="export">Export songs</button>
        <label class="btn ghost file-btn">Import backup<input type="file" id="import" accept=".json,application/json" hidden></label>
      </div>
    </section>`;

  // Find songs
  const q = $(root, '#q') as HTMLInputElement;
  root.querySelectorAll<HTMLAnchorElement>('.site').forEach((a) =>
    a.addEventListener('click', () => {
      const site = SITES[Number(a.dataset.i)];
      a.href = q.value.trim() ? site.search(q.value.trim()) : site.home;
    }),
  );
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && q.value.trim()) window.open(SITES[0].search(q.value.trim()), '_blank', 'noopener');
  });

  // Mic settings
  $(root, '#sens').addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    settings.set({ sensitivity: v });
    audio.setSensitivity(v);
    $(root, '#sens-val').textContent = String(v);
  });
  $(root, '#strict').addEventListener('change', (e) => settings.set({ strictness: (e.target as HTMLSelectElement).value as never }));
  $(root, '#click').addEventListener('change', (e) => settings.set({ clickSound: (e.target as HTMLInputElement).checked }));
  $(root, '#lefty').addEventListener('change', (e) => settings.set({ leftHanded: (e.target as HTMLInputElement).checked }));
  $(root, '#lat-reset').addEventListener('click', () => {
    settings.set({ latencyMs: null });
    $(root, '#lat').textContent = latText();
  });

  const levelEl = $(root, '#level');
  const dot = $(root, '#onset-dot');
  const offOnset = audio.onOnset(() => {
    dot.classList.remove('blink');
    void dot.offsetWidth;
    dot.classList.add('blink');
  });
  let raf = 0;
  const meter = () => {
    levelEl.style.width = `${Math.min(100, Math.sqrt(audio.level) * 260)}%`;
    raf = requestAnimationFrame(meter);
  };
  raf = requestAnimationFrame(meter);
  root.querySelector('#sens')!.addEventListener('pointerdown', () => void audio.startMic().catch(() => {}), { once: true });

  $(root, '#calibrate').addEventListener('click', () => void calibrate(root));

  // Backup
  $(root, '#export').addEventListener('click', () => {
    const blob = new Blob([songs.exportJson()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `uke-songs-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  $(root, '#import').addEventListener('change', async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      toast(`Imported ${songs.importJson(await f.text())} songs`);
    } catch (err) {
      toast(`Couldn't import: ${(err as Error).message}`);
    }
  });

  if (params[0]) requestAnimationFrame(() => document.getElementById(params[0])?.scrollIntoView({ block: 'start' }));

  return () => {
    offOnset();
    cancelAnimationFrame(raf);
  };
}

function latText() {
  const l = settings.get().latencyMs;
  return l === null ? 'Not calibrated (estimating)' : `${Math.round(l)} ms`;
}

async function calibrate(root: HTMLElement) {
  const status = $(root, '#cal-status');
  try {
    await audio.startMic();
  } catch (err) {
    status.textContent = `Mic unavailable: ${(err as Error).message}`;
    return;
  }
  const ctx = audio.context();
  const beat = 60 / 80;
  const countIn = 4;
  const measured = 8;
  const t0 = ctx.currentTime + 0.4;
  const clicks: number[] = [];
  for (let i = 0; i < countIn + measured; i++) {
    const t = t0 + i * beat;
    audio.click(t, i < countIn);
    if (i >= countIn) clicks.push(t);
  }
  const onsets: number[] = [];
  const off = audio.onOnset((o) => onsets.push(o.time));
  status.className = 'feedback';
  status.textContent = 'Listen to 4 high clicks, then strum a muted chuck exactly on each of the next 8 clicks…';
  await new Promise((r) => setTimeout(r, (0.4 + (countIn + measured) * beat + 0.5) * 1000));
  off();
  const diffs: number[] = [];
  for (const c of clicks) {
    // Without headphones the mic hears the click itself; that echo arrives after exactly the
    // output+input delay we want, so the earliest attack after each click is the best measure.
    const near = onsets.map((o) => o - c).filter((d) => d > 0 && d < 0.4);
    if (near.length) diffs.push(Math.min(...near));
  }
  if (diffs.length < 5) {
    status.className = 'feedback bad';
    status.textContent = `Only caught ${diffs.length} of 8 strums. Strum a bit harder, or raise sensitivity, and try again.`;
    return;
  }
  diffs.sort((a, b) => a - b);
  const median = diffs[diffs.length >> 1];
  settings.set({ latencyMs: median * 1000 });
  $(root, '#lat').textContent = latText();
  status.className = 'feedback good';
  status.textContent = `Calibrated: ${Math.round(median * 1000)} ms (from ${diffs.length} strums).`;
}

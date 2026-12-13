import { audio } from '../audio/engine';
import { chordShape, shapeMidis, transposeChord } from '../music/chords';
import { PlaySession, WaitSession, type Grade, type PassSummary } from '../practice/session';
import { eventAt } from '../practice/targets';
import type { SongEvent } from '../song/model';
import { parseSong } from '../song/parser';
import { songs } from '../song/storage';
import { settings } from '../settings';
import { $, chordDiagram, esc, keepAwake, patternHtml, sheetHtml, spotifyUrl, toast } from '../ui';

type Mode = 'wait' | 'play';

const prefsKey = (id: string) => `uke.songprefs.${id}`;

export function songView(root: HTMLElement, params: string[]) {
  const record = songs.get(params[0]);
  if (!record) {
    location.hash = '#/';
    return;
  }
  const song = parseSong(record.source);
  if (!song.title) song.title = record.title;
  const saved = JSON.parse(localStorage.getItem(prefsKey(record.id)) ?? '{}');
  const state = {
    mode: (saved.mode ?? 'wait') as Mode,
    speed: (saved.speed ?? 1) as number,
    transpose: (saved.transpose ?? 0) as number,
    section: (saved.section ?? -1) as number, // -1 = whole song
    loop: (saved.loop ?? false) as boolean,
    index: 0,
  };
  const savePrefs = () =>
    localStorage.setItem(prefsKey(record.id), JSON.stringify({ mode: state.mode, speed: state.speed, transpose: state.transpose, section: state.section, loop: state.loop }));

  let wait: WaitSession | null = null;
  let play: PlaySession | null = null;
  let raf = 0;
  let levelRaf = 0;

  root.innerHTML = `
    <header class="song-head">
      <a class="btn ghost" href="#/">←</a>
      <div class="title-block"><div class="song-title">${esc(song.title)}</div><div class="song-meta">${esc(song.artist)}${song.capo ? ` · capo ${song.capo}` : ''}</div></div>
      <a class="btn spotify" href="${esc(spotifyUrl(song))}" target="_blank" rel="noopener">▶ Spotify</a>
      <a class="btn ghost" href="#/edit/${record.id}">Edit</a>
    </header>
    <div class="practice">
      <aside class="panel">
        <div class="now">
          <div class="now-main"><div id="now-diagram"></div><div id="now-label" class="now-label"></div></div>
          <div class="now-next"><div class="next-cap">next</div><div id="next-diagram"></div><div id="next-label" class="next-label"></div></div>
        </div>
        <div id="pattern-live" class="pattern-live"></div>
        <div id="feedback" class="feedback">Tap Start, then play.</div>
        <div class="meter"><div id="level"></div><span id="onset-dot"></span></div>
        <div class="controls">
          <div class="seg" id="mode">
            <button data-mode="wait">Wait</button><button data-mode="play">Play-along</button>
          </div>
          <div class="row">
            <button class="btn primary big" id="start">Start</button>
            <button class="btn ghost" id="hear" title="Hear it">♪ Hear</button>
            <button class="btn ghost" id="restart" title="Back to start">↺</button>
          </div>
          <label class="ctl">Section
            <select id="section"><option value="-1">Whole song</option>${song.sections
              .map((s, i) => (s.firstEvent >= 0 ? `<option value="${i}">${esc(s.name)}</option>` : ''))
              .join('')}</select>
          </label>
          <label class="ctl check"><input type="checkbox" id="loop"> Loop section</label>
          <label class="ctl">Speed <span id="speed-val"></span>
            <input type="range" id="speed" min="0.4" max="1.25" step="0.05">
          </label>
          <div class="ctl">Transpose
            <span class="stepper"><button class="btn ghost" id="tr-down">−</button><span id="tr-val">0</span><button class="btn ghost" id="tr-up">+</button></span>
          </div>
        </div>
        <div id="summary" class="summary-box" hidden></div>
      </aside>
      <main class="sheet" id="sheet"></main>
    </div>
  `;

  const sheet = $(root, '#sheet');
  const feedback = $(root, '#feedback');
  const startBtn = $(root, '#start') as HTMLButtonElement;
  const evEls = new Map<number, HTMLElement[]>();

  const tr = (c: string) => transposeChord(c, state.transpose);

  function renderSheet() {
    sheet.innerHTML = sheetHtml(song, state.transpose);
    evEls.clear();
    sheet.querySelectorAll<HTMLElement>('.ev').forEach((el) => {
      const id = Number(el.dataset.ev);
      if (!evEls.has(id)) evEls.set(id, []);
      evEls.get(id)!.push(el);
    });
    highlight(state.index);
  }

  function range(): [number, number] {
    if (state.section >= 0) {
      const s = song.sections[state.section];
      return [s.firstEvent, s.lastEvent];
    }
    return [0, song.events.length - 1];
  }

  let lastHighlighted = -1;
  function highlight(i: number) {
    if (i === lastHighlighted && evEls.get(i)?.[0]?.classList.contains('current')) return;
    evEls.get(lastHighlighted)?.forEach((el) => el.classList.remove('current'));
    lastHighlighted = i;
    const els = evEls.get(i);
    els?.forEach((el) => el.classList.add('current'));
    if (els?.[0]) scrollToEvent(els[0]);
    showNow(i);
  }

  /** Keep the current chord in view, below the pinned panel on phones. */
  function scrollToEvent(el: HTMLElement) {
    const panel = root.querySelector<HTMLElement>('.panel')!;
    const pinned = window.innerWidth < 900 && getComputedStyle(panel).position === 'sticky';
    const top = pinned ? panel.getBoundingClientRect().bottom : 0;
    const target = top + (window.innerHeight - top) * 0.3;
    const y = el.getBoundingClientRect().top;
    if (Math.abs(y - target) > 40) window.scrollBy({ top: y - target, behavior: 'smooth' });
  }

  function describe(e: SongEvent | undefined): { diagram: string; label: string } {
    if (!e) return { diagram: '', label: '' };
    if (e.kind === 'chord') return { diagram: chordDiagram(tr(e.chord), 'lg'), label: tr(e.chord) };
    const names = ['G', 'C', 'E', 'A'];
    const label = e.notes.map((n) => `${names[n.string]}${n.fret}`).join(' + ');
    return { diagram: `<div class="note-big">${esc(label)}</div>`, label: 'string + fret' };
  }

  function nextChordEvent(i: number): SongEvent | undefined {
    const cur = song.events[i];
    for (let k = i + 1; k < song.events.length; k++) {
      const e = song.events[k];
      if (cur?.kind === 'chord' && e.kind === 'chord' && e.chord === cur.chord) continue;
      return e;
    }
    return undefined;
  }

  function showNow(i: number) {
    const now = describe(song.events[i]);
    $(root, '#now-diagram').innerHTML = now.diagram;
    $(root, '#now-label').textContent = now.label;
    const next = describe(nextChordEvent(i));
    $(root, '#next-diagram').innerHTML = next.diagram.replace('diagram lg', 'diagram md');
    $(root, '#next-label').textContent = next.label;
    const e = song.events[i];
    $(root, '#pattern-live').innerHTML = e?.kind === 'chord' && e.pattern ? patternHtml(e.pattern) : '';
  }

  function setFeedback(text: string, cls = '') {
    feedback.textContent = text;
    feedback.className = `feedback ${cls}`;
  }

  function clearGrades() {
    sheet.querySelectorAll('.good, .ok, .bad, .done').forEach((el) => el.classList.remove('good', 'ok', 'bad', 'done'));
  }

  function hear(i = state.index) {
    const e = song.events[i];
    if (!e) return;
    if (e.kind === 'chord') {
      const shape = chordShape(tr(e.chord));
      if (shape) audio.strum(shapeMidis(shape).map((m) => m + song.capo));
    } else e.notes.forEach((n) => audio.playNote(n.midi + song.capo));
  }

  // ----- running -----

  function stop() {
    wait?.stop();
    play?.stop();
    wait = null;
    play = null;
    cancelAnimationFrame(raf);
    startBtn.textContent = 'Start';
    startBtn.classList.remove('running');
    root.classList.remove('is-running');
    void keepAwake(false);
  }

  async function start() {
    try {
      await audio.startMic();
    } catch (err) {
      setFeedback(`Mic unavailable: ${(err as Error).message}`, 'bad');
      return;
    }
    clearGrades();
    $(root, '#summary').hidden = true;
    const [from, to] = range();
    if (state.index < from || state.index > to) state.index = from;
    startBtn.textContent = 'Stop';
    startBtn.classList.add('running');
    root.classList.add('is-running');
    void keepAwake(true);

    if (state.mode === 'wait') {
      highlight(state.index);
      setFeedback(prompt(song.events[state.index]));
      wait = new WaitSession(song, state.index, to, state.transpose, {
        onResult(id, j) {
          if (j.ok) {
            evEls.get(id)?.forEach((el) => el.classList.add('done'));
            setFeedback('✓', 'good');
          } else setFeedback(j.heard && j.heard !== 'not quite' ? `Heard ${j.heard} — try again` : 'Not quite — try again', 'bad');
        },
        onAdvance(i) {
          state.index = i;
          highlight(i);
          setTimeout(() => wait && setFeedback(prompt(song.events[i])), 350);
        },
        onDone() {
          if (state.loop) {
            clearGrades();
            state.index = from;
            if (wait) wait.index = from;
            highlight(from);
            setFeedback('Again from the top!', 'good');
          } else {
            stop();
            setFeedback('🎉 Done! Try Play-along next.', 'good');
          }
        },
      });
      wait.start();
      return;
    }

    play = new PlaySession(song, state.index, to, state.speed, state.loop, state.transpose, {
      onGrade(id, g: Grade) {
        evEls.get(id)?.forEach((el) => {
          el.classList.remove('good', 'ok', 'bad');
          el.classList.add(g);
        });
      },
      onPassEnd(s) {
        showSummary(s);
        if (state.loop) clearGrades();
      },
      onFinished() {
        stop();
      },
    });
    play.start();
    const session = play;
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__play = play;
    let lastSlot = -2;
    const loopFrame = () => {
      if (!session.running) return;
      const b = session.beatNow();
      const startBeat = song.events[from].beat;
      if (b < startBeat) {
        const count = Math.ceil(startBeat - b);
        setFeedback(count <= song.beatsPerBar ? `Count-in… ${count}` : 'Get ready…');
      } else {
        const i = Math.max(from, eventAt(song, b));
        if (i !== state.index || feedback.textContent?.startsWith('Count')) {
          state.index = i;
          highlight(i);
          setFeedback(`${session.bpm.toFixed(0)} bpm`);
        }
        // Light up the strum pattern slot.
        const e = song.events[i];
        if (e?.kind === 'chord' && e.pattern) {
          const slotBeats = song.beatsPerBar / e.pattern.length;
          const slot = Math.floor((((b % song.beatsPerBar) + song.beatsPerBar) % song.beatsPerBar) / slotBeats);
          if (slot !== lastSlot) {
            lastSlot = slot;
            $(root, '#pattern-live').innerHTML = patternHtml(e.pattern, slot);
          }
        }
      }
      raf = requestAnimationFrame(loopFrame);
    };
    raf = requestAnimationFrame(loopFrame);
  }

  function prompt(e: SongEvent | undefined): string {
    if (!e) return '';
    if (e.kind === 'chord') return `Strum ${tr(e.chord)}`;
    return e.notes.length === 1 ? 'Pick the note' : 'Pick these notes together';
  }

  function showSummary(s: PassSummary) {
    const box = $(root, '#summary');
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
    const off = Math.round(s.meanOffsetMs);
    const tendency = Math.abs(off) < 15 ? 'right on the beat' : off > 0 ? `${off} ms late on average` : `${-off} ms early on average`;
    box.hidden = false;
    box.innerHTML = `
      <div class="sum-row"><span>On time</span><b>${pct(s.onTime, s.targets)}%</b><small>${s.onTime}/${s.targets} strums</small></div>
      <div class="sum-row"><span>Right chord</span><b>${pct(s.chordRight, s.chordChecks)}%</b><small>${s.chordRight}/${s.chordChecks} checked</small></div>
      <div class="sum-note">You were ${tendency}.${s.extras > 3 ? ` ${s.extras} extra strums.` : ''}</div>`;
  }

  // ----- controls -----

  function syncControls() {
    root.querySelectorAll<HTMLElement>('#mode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
    ($(root, '#section') as HTMLSelectElement).value = String(state.section);
    ($(root, '#loop') as HTMLInputElement).checked = state.loop;
    ($(root, '#speed') as HTMLInputElement).value = String(state.speed);
    $(root, '#speed-val').textContent = `${Math.round(state.speed * 100)}% · ${Math.round(song.tempo * state.speed)} bpm`;
    $(root, '#tr-val').textContent = state.transpose > 0 ? `+${state.transpose}` : String(state.transpose);
    savePrefs();
  }

  const restartIfRunning = () => {
    if (wait || play) {
      stop();
      void start();
    }
  };

  root.querySelectorAll<HTMLElement>('#mode button').forEach((b) =>
    b.addEventListener('click', () => {
      stop();
      state.mode = b.dataset.mode as Mode;
      syncControls();
      setFeedback(
        state.mode === 'wait'
          ? 'The song waits for you to play each chord.'
          : settings.get().latencyMs === null
            ? 'Tip: run Calibrate in Settings first so timing is fair.'
            : 'Play along with the click. Headphones help!',
      );
    }),
  );
  startBtn.addEventListener('click', () => (wait || play ? stop() : void start()));
  $(root, '#hear').addEventListener('click', () => hear());
  $(root, '#restart').addEventListener('click', () => {
    stop();
    clearGrades();
    state.index = range()[0];
    highlight(state.index);
  });
  $(root, '#section').addEventListener('change', (e) => {
    stop();
    state.section = Number((e.target as HTMLSelectElement).value);
    state.index = range()[0];
    highlight(state.index);
    syncControls();
  });
  $(root, '#loop').addEventListener('change', (e) => {
    state.loop = (e.target as HTMLInputElement).checked;
    syncControls();
  });
  $(root, '#speed').addEventListener('input', (e) => {
    state.speed = Number((e.target as HTMLInputElement).value);
    syncControls();
  });
  $(root, '#speed').addEventListener('change', restartIfRunning);
  const transposeBy = (d: number) => {
    stop();
    state.transpose = Math.max(-11, Math.min(11, state.transpose + d));
    syncControls();
    renderSheet();
  };
  $(root, '#tr-down').addEventListener('click', () => transposeBy(-1));
  $(root, '#tr-up').addEventListener('click', () => transposeBy(1));

  // Tap a chord/note in the sheet: jump there (and hear it when stopped).
  sheet.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('.ev');
    if (!el) return;
    const id = Number(el.dataset.ev);
    if (play) return;
    const [from, to] = range();
    if (id < from || id > to) {
      state.section = -1;
      syncControls();
    }
    state.index = id;
    if (wait) wait.index = id;
    highlight(id);
    if (!wait) hear(id);
  });

  // Live input meter + onset blink, so you can see the mic is hearing you.
  const levelEl = $(root, '#level');
  const dot = $(root, '#onset-dot');
  const offOnset = audio.onOnset(() => {
    dot.classList.remove('blink');
    void dot.offsetWidth;
    dot.classList.add('blink');
  });
  const meter = () => {
    levelEl.style.width = `${Math.min(100, Math.sqrt(audio.level) * 260)}%`;
    levelRaf = requestAnimationFrame(meter);
  };
  levelRaf = requestAnimationFrame(meter);

  const onHide = () => document.hidden && stop();
  document.addEventListener('visibilitychange', onHide);

  renderSheet();
  syncControls();
  state.index = range()[0];
  highlight(state.index);
  if (!song.events.length) toast('No chords found — tap Edit');

  return () => {
    stop();
    offOnset();
    cancelAnimationFrame(levelRaf);
    document.removeEventListener('visibilitychange', onHide);
  };
}

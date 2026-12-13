import { audio } from '../audio/engine';
import { freqToMidi, midiName, STRING_NAMES, UKE_OPEN_MIDI } from '../music/theory';
import { $ } from '../ui';

export function tunerView(root: HTMLElement) {
  root.innerHTML = `
    <header class="page-head"><h1>Tuner</h1><span class="hint">Standard GCEA, high G</span></header>
    <div class="tuner">
      <div class="strings">${UKE_OPEN_MIDI.map((m, i) => `<button class="string-btn" data-i="${i}">${STRING_NAMES[i]}<small>${midiName(m)}</small></button>`).join('')}</div>
      <div class="tuner-note" id="note">–</div>
      <div class="gauge"><div class="gauge-zero"></div><div class="needle" id="needle"></div></div>
      <div class="tuner-cents" id="cents">Tap Start and pluck a string</div>
      <button class="btn primary big" id="start">Start</button>
      <p class="hint">Tap a string above to hear its reference note.</p>
    </div>`;

  const noteEl = $(root, '#note');
  const needle = $(root, '#needle');
  const centsEl = $(root, '#cents');
  const btns = root.querySelectorAll<HTMLElement>('.string-btn');
  btns.forEach((b) => b.addEventListener('click', () => audio.playNote(UKE_OPEN_MIDI[Number(b.dataset.i)])));

  let raf = 0;
  const history: number[] = [];
  let silentFrames = 0;
  const frame = () => {
    const { hz, clarity } = audio.pitch();
    if (hz && clarity > 0.92) {
      silentFrames = 0;
      history.push(freqToMidi(hz));
      if (history.length > 7) history.shift();
      const midi = [...history].sort((a, b) => a - b)[history.length >> 1];
      // Which uke string is this closest to?
      let s = 0;
      UKE_OPEN_MIDI.forEach((m, i) => Math.abs(midi - m) < Math.abs(midi - UKE_OPEN_MIDI[s]) && (s = i));
      const target = Math.abs(midi - UKE_OPEN_MIDI[s]) <= 2.5 ? UKE_OPEN_MIDI[s] : Math.round(midi);
      const cents = Math.round((midi - target) * 100);
      noteEl.textContent = midiName(target);
      needle.style.transform = `translateX(${Math.max(-50, Math.min(50, cents))}%)`;
      const inTune = Math.abs(cents) <= 5;
      root.querySelector('.tuner')!.classList.toggle('in-tune', inTune);
      centsEl.textContent = inTune ? 'In tune ✓' : cents < 0 ? `${-cents}¢ flat — tighten` : `${cents}¢ sharp — loosen`;
      btns.forEach((b, i) => b.classList.toggle('on', target === UKE_OPEN_MIDI[i]));
    } else if (++silentFrames > 40) history.length = 0;
    raf = requestAnimationFrame(frame);
  };

  $(root, '#start').addEventListener('click', async (e) => {
    const btn = e.target as HTMLButtonElement;
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
      btn.textContent = 'Start';
      return;
    }
    try {
      await audio.startMic();
      btn.textContent = 'Stop';
      raf = requestAnimationFrame(frame);
    } catch (err) {
      centsEl.textContent = `Mic unavailable: ${(err as Error).message}`;
    }
  });

  return () => cancelAnimationFrame(raf);
}

import './style.css';
import { audio } from './audio/engine';
import { keepAwake } from './ui';
import { libraryView } from './views/library';
import { importView } from './views/import';
import { songView } from './views/song';
import { tunerView } from './views/tuner';
import { chordsView } from './views/chords';
import { settingsView } from './views/settings';

export type View = (root: HTMLElement, params: string[]) => void | (() => void);

const routes: [RegExp, View, string][] = [
  [/^$/, libraryView, 'songs'],
  [/^song\/(.+)$/, songView, ''],
  [/^import$/, importView, 'songs'],
  [/^edit\/(.+)$/, importView, 'songs'],
  [/^tuner$/, tunerView, 'tuner'],
  [/^chords$/, chordsView, 'chords'],
  [/^settings(?:\/(\w+))?$/, settingsView, 'settings'],
];

const root = document.getElementById('app')!;
let cleanup: (() => void) | void;

function route() {
  cleanup?.();
  cleanup = undefined;
  void keepAwake(false);
  const path = location.hash.replace(/^#\/?/, '');
  for (const [re, view, tab] of routes) {
    const m = re.exec(path);
    if (!m) continue;
    document.body.dataset.view = tab || 'focus';
    document.querySelectorAll<HTMLElement>('#tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
    root.innerHTML = '';
    root.scrollTop = 0;
    window.scrollTo(0, 0);
    cleanup = view(root, m.slice(1).filter((x) => x !== undefined));
    return;
  }
  location.hash = '#/';
}

window.addEventListener('hashchange', route);
// Release the mic when the app goes to the background.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) audio.stopMic();
});
route();

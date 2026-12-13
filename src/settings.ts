import type { Strictness } from './audio/analysis';

export interface Settings {
  latencyMs: number | null; // from calibration; null = estimate
  sensitivity: number; // onset detection 1..10
  strictness: Strictness;
  clickSound: boolean; // audible metronome in play-along (use headphones!)
  leftHanded: boolean;
}

const KEY = 'uke.settings';
const DEFAULTS: Settings = { latencyMs: null, sensitivity: 6, strictness: 'normal', clickSound: true, leftHanded: false };

let current: Settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };

export const settings = {
  get: (): Settings => current,
  set(patch: Partial<Settings>) {
    current = { ...current, ...patch };
    localStorage.setItem(KEY, JSON.stringify(current));
  },
};

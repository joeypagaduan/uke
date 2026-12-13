import type { SongRecord } from './model';
import { parseSong } from './parser';
import { DEMO_SONGS } from './demos';

const KEY = 'uke.songs';

function load(): SongRecord[] {
  const raw = localStorage.getItem(KEY);
  if (raw) return JSON.parse(raw);
  // First run: seed the demos.
  const now = Date.now();
  const seeded = DEMO_SONGS.map((source, i) => record(source, now + i));
  localStorage.setItem(KEY, JSON.stringify(seeded));
  return seeded;
}

function record(source: string, now = Date.now(), id: string = crypto.randomUUID()): SongRecord {
  const s = parseSong(source);
  return { id, source, title: s.title || 'Untitled', artist: s.artist, createdAt: now, updatedAt: now };
}

function save(all: SongRecord[]) {
  localStorage.setItem(KEY, JSON.stringify(all));
}

export const songs = {
  all: (): SongRecord[] => load().sort((a, b) => b.updatedAt - a.updatedAt),
  get: (id: string) => load().find((s) => s.id === id) ?? null,
  /** Create or update. Returns the id. */
  put(source: string, id?: string): string {
    const all = load();
    const existing = id ? all.find((s) => s.id === id) : undefined;
    if (existing) {
      const r = record(source, Date.now(), existing.id);
      Object.assign(existing, { ...r, createdAt: existing.createdAt });
      save(all);
      return existing.id;
    }
    const r = record(source);
    all.push(r);
    save(all);
    return r.id;
  },
  remove(id: string) {
    save(load().filter((s) => s.id !== id));
  },
  exportJson: () => JSON.stringify(load(), null, 2),
  importJson(json: string): number {
    const incoming = JSON.parse(json) as SongRecord[];
    if (!Array.isArray(incoming)) throw new Error('Not a song backup file');
    const all = load();
    let n = 0;
    for (const r of incoming) {
      if (typeof r?.source !== 'string') continue;
      const i = all.findIndex((s) => s.id === r.id);
      if (i >= 0) all[i] = r;
      else all.push(r);
      n++;
    }
    save(all);
    return n;
  },
};

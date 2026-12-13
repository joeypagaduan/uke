/** Karplus–Strong plucked string, mixed into `out` starting at sample `start`. */
export function renderPluck(out: Float32Array, start: number, freq: number, sampleRate: number, gain = 0.3, seed = 1) {
  const period = Math.max(2, Math.round(sampleRate / freq));
  const ring = new Float32Array(period);
  let s = seed * 9301 + 49297;
  const rand = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  // Slightly low-passed noise burst = a softer, nylon-string attack.
  let prev = 0;
  for (let i = 0; i < period; i++) {
    const n = rand() * 2 - 1;
    prev = prev * 0.5 + n * 0.5;
    ring[i] = prev;
  }
  // Higher strings decay a little faster, like the real thing.
  const decay = 0.996 - Math.min(0.004, freq / 400000);
  let idx = 0;
  const len = out.length - start;
  const fadeStart = Math.max(0, len - Math.round(sampleRate * 0.05));
  for (let i = 0; i < len; i++) {
    const cur = ring[idx];
    const next = ring[(idx + 1) % period];
    ring[idx] = decay * 0.5 * (cur + next);
    idx = (idx + 1) % period;
    const fade = i > fadeStart ? 1 - (i - fadeStart) / (len - fadeStart) : 1;
    out[start + i] += cur * gain * fade;
  }
}

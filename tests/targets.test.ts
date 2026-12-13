import { describe, expect, it } from 'vitest';
import { parseSong } from '../src/song/parser';
import { eventAt, eventTargets } from '../src/practice/targets';

describe('strum targets', () => {
  it('expands a pattern across a chord', () => {
    const s = parseSong('{pattern: D-DU-UDU}\n| C | G . Am . |');
    const t = eventTargets(s, s.events[0]);
    expect(t.map((x) => `${x.beat}${x.dir}`)).toEqual(['0D', '1D', '1.5U', '2.5U', '3D', '3.5U']);
    // G covers beats 4-6 of bar 2: slots D(4) D(5) U(5.5)
    expect(eventTargets(s, s.events[1]).map((x) => x.beat)).toEqual([4, 5, 5.5]);
    // Am covers 6-8: U(6.5) D(7) U(7.5) — starts on a rest, which is fine
    expect(eventTargets(s, s.events[2]).map((x) => x.beat)).toEqual([6.5, 7, 7.5]);
  });
  it('single strum without a pattern, chucks recognised', () => {
    const s = parseSong('| C |\n{pattern: DXDX}\n| G |');
    expect(eventTargets(s, s.events[0])).toHaveLength(1);
    expect(eventTargets(s, s.events[1]).map((x) => x.kind)).toEqual(['strum', 'chuck', 'strum', 'chuck']);
  });
  it('finds the event at a beat', () => {
    const s = parseSong('| C | G | Am |');
    expect(eventAt(s, 0)).toBe(0);
    expect(eventAt(s, 5.5)).toBe(1);
    expect(eventAt(s, 99)).toBe(2);
    expect(eventAt(s, -1)).toBe(-1);
  });
});

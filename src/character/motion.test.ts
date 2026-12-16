import { describe, expect, it } from 'vitest';
import { DURATION, HIT_AT, clamp01, easeInOutCubic, easeOutCubic, lerp, phase } from './motion';

describe('motion helpers', () => {
  it('keeps hit timing inside the action duration', () => {
    for (const action of ['punch', 'slap', 'scissors', 'tail'] as const) {
      expect(DURATION[action]).toBeGreaterThan(0.3);
      expect(HIT_AT[action]).toBeGreaterThan(0.3);
      expect(HIT_AT[action]).toBeLessThan(0.9);
    }
  });

  it('clamps and interpolates', () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(2)).toBe(1);
    expect(lerp(0, 10, 0.25)).toBe(2.5);
    expect(phase(0.5, 0.25, 0.75)).toBe(0.5);
    expect(phase(0.1, 0.25, 0.75)).toBe(0);
  });

  it('easings map [0,1] onto [0,1] monotonically', () => {
    for (const fn of [easeOutCubic, easeInOutCubic]) {
      expect(fn(0)).toBe(0);
      expect(fn(1)).toBe(1);
      let prev = -1;
      for (let i = 0; i <= 20; i++) {
        const v = fn(i / 20);
        expect(v).toBeGreaterThanOrEqual(prev);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        prev = v;
      }
    }
  });
});

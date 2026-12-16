export type FishMaidAction = 'punch' | 'slap' | 'scissors' | 'tail';

/** Action duration in seconds. */
export const DURATION: Record<FishMaidAction, number> = {
  punch: 0.62,
  slap: 0.58,
  scissors: 0.82,
  tail: 0.8,
};

/** Normalized progress at which the hit / impact effect fires. */
export const HIT_AT: Record<FishMaidAction, number> = {
  punch: 0.56,
  slap: 0.58,
  scissors: 0.6,
  tail: 0.56,
};

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp01(t), 3);
export const easeInOutCubic = (t: number) => {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
};
export const phase = (p: number, a: number, b: number) => clamp01((p - a) / (b - a));

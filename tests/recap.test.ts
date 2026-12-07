import { describe, expect, it } from 'vitest';
import { computeRecapRate } from '../src/core/recap';

describe('Slow-Mo Recap speed calculation', () => {
  it('uses configured recapSpeed when current speed is noticeably faster', () => {
    expect(computeRecapRate(1.65, 1.0)).toBe(1.0);
    expect(computeRecapRate(2.2, 1.1)).toBe(1.1);
    expect(computeRecapRate(1.4, 0.75)).toBe(0.75);
  });

  it('steps down below current speed when already playing slowly or at 1.0x', () => {
    expect(computeRecapRate(1.0, 1.0)).toBe(0.85);
    expect(computeRecapRate(0.85, 1.0)).toBe(0.7);
    expect(computeRecapRate(0.55, 1.0)).toBe(0.5);
  });

  it('clamps out-of-range configured speeds and handles non-finite current rates', () => {
    expect(computeRecapRate(Number.NaN, 1.0)).toBe(0.85);
    expect(computeRecapRate(1.8, 0.1)).toBe(0.5);
    expect(computeRecapRate(2.0, 3.0)).toBe(1.25);
  });
});

import { describe, expect, it } from 'vitest';
import { combineTemperature, otherModelsWeight } from './temperature';

describe('température de plusieurs modèles', () => {
  it('compte ICON double en bas', () => {
    expect(combineTemperature(-2, [-6, -6], 1200)).toBe(-4);
  });

  it('ne garde qu’ICON en altitude, sans saut entre les deux', () => {
    expect(combineTemperature(-2, [-6, -6], 2300)).toBe(-2);
    expect(otherModelsWeight(1800)).toBeCloseTo(0.5);
    const between = combineTemperature(-2, [-6, -6], 1800) as number;
    expect(between).toBeGreaterThan(-4);
    expect(between).toBeLessThan(-2);
  });

  it('se passe d’ICON quand il manque, même en altitude', () => {
    expect(combineTemperature(null, [-6, -4], 2300)).toBe(-5);
    expect(combineTemperature(null, [null, -4], 2300)).toBe(-4);
    expect(combineTemperature(null, [null, null], 2300)).toBeNull();
  });
});

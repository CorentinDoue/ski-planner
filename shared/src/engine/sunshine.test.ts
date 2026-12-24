import { describe, expect, it } from 'vitest';
import { sunshineFromRadiation } from './sunshine';

describe('durée de soleil déduite du rayonnement', () => {
  it('donne une heure presque pleine par ciel clair', () => {
    expect(sunshineFromRadiation(360, 500)).toBeGreaterThan(0.95 * 3600);
  });

  it('donne une demi-heure environ sous un ciel à moitié voilé', () => {
    expect(sunshineFromRadiation(240, 500) / 3600).toBeCloseTo(0.5, 1);
  });

  it('ne voit pas de soleil sous un ciel couvert', () => {
    expect(sunshineFromRadiation(100, 500)).toBeLessThan(60);
    expect(sunshineFromRadiation(0, 500)).toBe(0);
  });

  it('ne dépasse jamais une heure', () => {
    expect(sunshineFromRadiation(700, 500)).toBeLessThanOrEqual(3600);
  });

  it('croît avec la clarté du ciel', () => {
    const steps = Array.from({ length: 21 }, (_, step) =>
      sunshineFromRadiation(step * 25, 500),
    );
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('reste nulle la nuit et quand le soleil est rasant', () => {
    expect(sunshineFromRadiation(0, 0)).toBe(0);
    expect(sunshineFromRadiation(15, 20)).toBe(0);
  });
});

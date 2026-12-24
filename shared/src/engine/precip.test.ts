import { describe, expect, it } from 'vitest';
import { combinePrecip } from './precip';

describe('précipitations de plusieurs modèles', () => {
  it('garde la moyenne quand deux modèles sur trois voient une chute', () => {
    expect(combinePrecip([3, 1.5, 0])).toBeCloseTo(1.5);
    // Pas la médiane, qui rognerait les grosses chutes.
    expect(combinePrecip([9, 2, 1])).toBeCloseTo(4);
  });

  it('écarte une averse vue par un seul modèle', () => {
    expect(combinePrecip([6, 0, 0])).toBe(0);
    expect(combinePrecip([0, 0.05, 2])).toBeCloseTo(0.05);
  });

  it('moyenne les deux modèles restants à longue échéance', () => {
    expect(combinePrecip([null, 2, 0])).toBe(1);
    expect(combinePrecip([null, 2, 4])).toBe(3);
  });

  it('suit le dernier modèle, puis s’arrête avec lui', () => {
    expect(combinePrecip([null, null, 2])).toBe(2);
    expect(combinePrecip([null, null, null])).toBeNull();
  });
});

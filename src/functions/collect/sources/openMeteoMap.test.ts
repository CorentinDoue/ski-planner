import { describe, expect, it } from 'vitest';
import {
  MAP_HOURLY,
  MAP_MODELS,
  buildMapUrl,
  toHourlyCell,
} from './openMeteoMap';

/** Une heure de réponse, avec le rayonnement au sol de chaque modèle. */
const oneHour = (bestWm2: number | null, iconWm2: number | null) => {
  const series: Record<string, (number | null)[]> = {
    snowfall_best_match: [2],
    snowfall_icon_seamless: [7],
    rain_best_match: [0.5],
    precipitation_best_match: [3],
    shortwave_radiation_best_match: [bestWm2],
    terrestrial_radiation_best_match: [500],
    shortwave_radiation_icon_seamless: [iconWm2],
    terrestrial_radiation_icon_seamless: [500],
  };
  return {
    elevation: 1500,
    hourly: Object.assign({ time: ['2026-12-20T12:00'] }, series),
  };
};

describe('grille de la carte', () => {
  it('reste à un appel par maille : dix variables au plus', () => {
    const params = new URL(buildMapUrl([{ lat: 45, lon: 6 }])).searchParams;
    const variables = params.get('hourly')?.split(',') ?? [];
    const models = params.get('models')?.split(',') ?? [];
    expect(variables).toEqual([...MAP_HOURLY]);
    expect(models).toEqual([...MAP_MODELS]);
    expect(variables.length * models.length).toBeLessThanOrEqual(10);
    // Les variables journalières compteraient en plus.
    expect(params.has('daily')).toBe(false);
  });

  it('prend le soleil d’ICON, la neige et la pluie du meilleur modèle', () => {
    const cell = toHourlyCell(oneHour(360, 100));
    expect(cell.sunshineS[0]).toBeLessThan(60);
    expect(cell).toMatchObject({ snowCm: [2], rainMm: [0.5], precipMm: [3] });
  });

  it('se rabat sur l’autre modèle là où ICON s’arrête', () => {
    expect(toHourlyCell(oneHour(360, null)).sunshineS[0]).toBeGreaterThan(3400);
    expect(toHourlyCell(oneHour(null, null)).sunshineS[0]).toBeNull();
  });
});

import type { StationBandWeather } from '@ou-skier/shared';
import { describe, expect, it } from 'vitest';
import {
  MODELS,
  buildUrl,
  readOpenMeteoData,
  toHourlyInputs,
  toModelRun,
} from './openMeteo';

type ModelId = (typeof MODELS)[number];

/** Une heure de réponse Open-Meteo, avec le rayonnement au sol de chaque modèle. */
const oneHour = (groundWm2: Partial<Record<ModelId, number>>) => ({
  hourly: {
    time: ['2026-12-20T12:00'],
    ...Object.fromEntries(
      MODELS.flatMap((model) => [
        [`temperature_2m_${model}`, [-4]],
        [`shortwave_radiation_${model}`, [groundWm2[model] ?? null]],
        [`terrestrial_radiation_${model}`, [500]],
      ]),
    ),
  } as { time: string[] } & Record<string, (number | null)[]>,
});

describe('soleil et rayonnement', () => {
  it('demande le rayonnement, pas la durée de soleil d’Open-Meteo', () => {
    const url = buildUrl([
      { stationId: 'x', band: 'low', altM: 1500, lat: 45, lon: 6 },
    ]);
    const hourly = new URL(url).searchParams.get('hourly')?.split(',');
    expect(hourly).toContain('shortwave_radiation');
    expect(hourly).toContain('terrestrial_radiation');
    expect(hourly).not.toContain('sunshine_duration');
  });

  it('écarte Météo-France, trop ensoleillé', () => {
    const [hour] = toHourlyInputs(
      oneHour({
        meteofrance_seamless: 380,
        icon_seamless: 100,
        ecmwf_ifs025: 100,
      }),
    );
    expect(hour?.swRadWm2).toBe(100);
    expect(hour?.sunshineS).toBeLessThan(60);
    // Le désaccord sur le soleil se juge aussi sans lui.
    expect(hour?.members?.sunshineS).toHaveLength(2);
    expect(hour?.members?.precipMm).toHaveLength(3);
  });

  it('continue avec le modèle restant quand l’autre s’arrête', () => {
    const [hour] = toHourlyInputs(oneHour({ ecmwf_ifs025: 360 }));
    expect(hour?.swRadWm2).toBe(360);
    expect(hour?.sunshineS).toBeGreaterThan(3400);
    expect(hour?.members?.sunshineS[0]).toBeNull();
  });

  it('se rabat sur Météo-France plutôt que d’annoncer un ciel bouché', () => {
    const [hour] = toHourlyInputs(oneHour({ meteofrance_seamless: 360 }));
    expect(hour?.swRadWm2).toBe(360);
    expect(hour?.sunshineS).toBeGreaterThan(3400);
  });
});

describe('température', () => {
  const withTemps = (
    temps: Partial<Record<ModelId, number>>,
    wetBulbs: Partial<Record<ModelId, number>> = {},
  ) => {
    const location = oneHour({ icon_seamless: 100 });
    for (const model of MODELS) {
      location.hourly[`temperature_2m_${model}`] = [temps[model] ?? null];
      location.hourly[`wet_bulb_temperature_2m_${model}`] = [
        wetBulbs[model] ?? null,
      ];
    }
    return toHourlyInputs(location)[0];
  };

  it('compte ICON double, pour l’air comme pour la température humide', () => {
    const hour = withTemps(
      { meteofrance_seamless: -6, icon_seamless: -2, ecmwf_ifs025: -6 },
      { meteofrance_seamless: -8, icon_seamless: -4, ecmwf_ifs025: -8 },
    );
    expect(hour?.tempC).toBe(-4);
    expect(hour?.wetBulbC).toBe(-6);
  });

  it('continue avec les modèles restants à longue échéance', () => {
    expect(withTemps({ icon_seamless: -2, ecmwf_ifs025: -5 })?.tempC).toBe(-3);
    expect(withTemps({ ecmwf_ifs025: -5 })?.tempC).toBe(-5);
    expect(withTemps({})).toBeUndefined();
  });
});

describe('précipitations', () => {
  const rainy = (mm: Record<ModelId, number>) => {
    const location = oneHour({ icon_seamless: 100, ecmwf_ifs025: 100 });
    for (const model of MODELS) {
      location.hourly[`precipitation_${model}`] = [mm[model]];
    }
    return toHourlyInputs(location)[0];
  };

  it('ne retient pas une averse vue par un seul modèle', () => {
    const hour = rainy({
      meteofrance_seamless: 0,
      icon_seamless: 6,
      ecmwf_ifs025: 0,
    });
    expect(hour?.precipMm).toBe(0);
    // Elle compte toujours dans le désaccord entre modèles.
    expect(hour?.members?.precipMm).toEqual([0, 6, 0]);
  });

  it('garde la moyenne d’une chute vue par deux modèles', () => {
    const hour = rainy({
      meteofrance_seamless: 3,
      icon_seamless: 6,
      ecmwf_ifs025: 0,
    });
    expect(hour?.precipMm).toBe(3);
  });
});

describe('heure de calcul des modèles', () => {
  it('lit le départ du dernier calcul, en secondes UTC', () => {
    expect(
      toModelRun('ICON', {
        last_run_initialisation_time: Date.parse('2026-12-20T15:00:00Z') / 1000,
      }),
    ).toEqual({ label: 'ICON', runAt: '2026-12-20T15:00:00.000Z' });
  });

  it('ignore des métadonnées sans heure de calcul', () => {
    expect(toModelRun('ECMWF', {})).toBeUndefined();
  });

  it('relit une lecture enregistrée avant l’ajout des heures de calcul', () => {
    const bands: StationBandWeather[] = [];
    expect(readOpenMeteoData(bands)).toEqual({ bands, runs: [] });
    const data = { bands, runs: [{ label: 'ICON', runAt: 'x' }] };
    expect(readOpenMeteoData(data)).toBe(data);
  });
});

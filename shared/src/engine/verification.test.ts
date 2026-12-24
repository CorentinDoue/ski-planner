import { describe, expect, it } from 'vitest';
import type { HourlyInput, ObservedHour, WeatherPostSeries } from '../types';
import type { StationBandWeather } from './forecast';
import {
  measuredSnowfall,
  summarizeVerification,
  verifyDay,
  type VerificationRecord,
} from './verification';

const DATE = '2026-12-20';
const times = Array.from(
  { length: 24 },
  (_, hour) => `${DATE}T${String(hour).padStart(2, '0')}:00`,
);
const band = (
  altM: number,
  hour: Partial<HourlyInput>,
): StationBandWeather => ({
  stationId: 'x',
  band: 'high',
  altM,
  hours: times.map((time) => ({
    time,
    tempC: -5,
    wetBulbC: -6,
    precipMm: 0,
    windKmh: 10,
    gustKmh: 20,
    cloudPct: 0,
    cloudLowPct: 0,
    sunshineS: 1800,
    swRadWm2: 0,
    freezingLevelM: null,
    ...hour,
  })),
});
const post = (
  altM: number,
  hourAt: (hour: number) => Partial<ObservedHour>,
): WeatherPostSeries => ({
  id: 'p',
  name: 'Poste',
  altM,
  hours: times.map((time, hour) => ({ time, ...hourAt(hour) })),
});
const verify = (forecast: StationBandWeather[], series: WeatherPostSeries) =>
  Object.fromEntries(
    verifyDay({
      date: DATE,
      leadDays: 1,
      forecast,
      posts: { x: [series] },
    }).map((record) => [record.metric, record]),
  );

describe('vérification d’une journée', () => {
  it('compare chaque grandeur mesurée, avec le signe de l’écart', () => {
    const records = verify(
      [band(1800, {})],
      post(1800, () => ({
        tempC: -3,
        gustKmh: 50,
        precipMm: 0.5,
        sunshineS: 0,
      })),
    );
    expect(records.tempC).toMatchObject({ count: 1, error: -2, absError: 2 });
    expect(records.gustKmh).toMatchObject({ error: -30, absError: 30 });
    expect(records.precipMm).toMatchObject({ error: -12, absError: 12 });
    expect(records.sunPct).toMatchObject({ error: 50 });
    // Aucune hauteur mesurée : la neige n'est pas jugée.
    expect(records.snowCm).toBeUndefined();
  });

  it('ramène la température à l’altitude de la tranche', () => {
    const records = verify(
      [band(1900, {})],
      post(1700, () => ({ tempC: -3.9 })),
    );
    expect(records.tempC?.absError).toBeCloseTo(0);
  });

  it('juge la neige sur les hausses de hauteur', () => {
    const records = verify(
      [band(1800, { precipMm: 1 })],
      post(1800, (hour) => ({ tempC: -5, snowDepthCm: 100 + hour })),
    );
    // Environ 24 cm annoncés, 21 mesurés entre les points extrêmes.
    expect(records.snowCm?.count).toBe(1);
    expect(records.snowCm?.error).toBeGreaterThan(0);
    expect(records.snowCm?.error).toBeLessThan(6);
  });

  it('ignore un poste trop éloigné en altitude ou des relevés troués', () => {
    expect(
      verify(
        [band(1800, {})],
        post(1400, () => ({ tempC: -3 })),
      ),
    ).toEqual({});
    expect(
      verify(
        [band(1800, {})],
        post(1800, (hour) => (hour === 12 ? {} : { tempC: -3 })),
      ),
    ).toEqual({});
  });

  it('ne compte un poste qu’une fois, avec la tranche la plus proche', () => {
    const records = verify(
      [band(1600, { tempC: 0 }), band(1810, { tempC: -5 })],
      post(1800, () => ({ tempC: -5 })),
    );
    expect(records.tempC?.count).toBe(1);
    expect(records.tempC?.absError).toBeLessThan(0.1);
  });
});

describe('neige mesurée', () => {
  it('additionne les hausses, sans retrancher le tassement', () => {
    const depths = times.map((_, hour) =>
      hour < 8 ? 50 : hour < 18 ? 70 : 64,
    );
    expect(measuredSnowfall(depths)).toBe(20);
  });

  it('résiste à un saut de capteur et s’abstient sans mesures', () => {
    const depths = times.map((_, hour) => (hour === 12 ? 300 : 50));
    expect(measuredSnowfall(depths)).toBe(0);
    expect(measuredSnowfall(times.map(() => undefined))).toBeUndefined();
  });
});

describe('résumé', () => {
  it('moyenne les écarts par grandeur et par échéance', () => {
    const record = (
      date: string,
      count: number,
      error: number,
    ): VerificationRecord => ({
      date,
      leadDays: 1,
      metric: 'tempC',
      count,
      error,
      absError: Math.abs(error),
    });
    expect(
      summarizeVerification(
        [
          record('2026-11-01', 9, 90),
          record('2026-12-19', 1, 3),
          record('2026-12-20', 3, -1),
        ],
        '2026-12-01',
      ),
    ).toEqual([
      { leadDays: 1, metric: 'tempC', count: 4, meanError: 1, bias: 0.5 },
    ]);
  });
});

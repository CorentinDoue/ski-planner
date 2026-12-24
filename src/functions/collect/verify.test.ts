import type {
  StationBandWeather,
  VerificationRecord,
  WeatherPostSeries,
} from '@ou-skier/shared';
import { describe, expect, it } from 'vitest';
import { KEYS, type Storage } from './storage';
import { recentVerification, verifyForecasts } from './verify';

const NOW = new Date('2026-12-21T07:10:00Z');
const DATES = ['2026-12-18', '2026-12-19', '2026-12-20'];
const hoursOf = (dates: string[]): string[] =>
  dates.flatMap((date) =>
    Array.from(
      { length: 24 },
      (_, hour) => `${date}T${String(hour).padStart(2, '0')}:00`,
    ),
  );
const forecast = (tempC: number): StationBandWeather[] => [
  {
    stationId: 'x',
    band: 'high',
    altM: 1800,
    hours: hoursOf([...DATES, '2026-12-21', '2026-12-22']).map((time) => ({
      time,
      tempC,
      wetBulbC: tempC - 1,
      precipMm: 0,
      windKmh: 0,
      gustKmh: 0,
      cloudPct: 0,
      cloudLowPct: 0,
      sunshineS: 0,
      swRadWm2: 0,
      freezingLevelM: null,
    })),
  },
];
const posts: Record<string, WeatherPostSeries[]> = {
  x: [
    {
      id: 'p',
      name: 'Poste',
      altM: 1800,
      hours: hoursOf(DATES).map((time) => ({ time, tempC: -5 })),
    },
  ],
};

const setup = () => {
  const files = new Map<string, string>();
  const reads: string[] = [];
  const storage: Storage = {
    get: async (key) => {
      if (files.has(key)) reads.push(key);
      return files.get(key);
    },
    put: async (key, body) => void files.set(key, body),
  };
  const archive = (date: string, hour: number, tempC: number): void =>
    void files.set(
      KEYS.raw('open-meteo', date, hour),
      JSON.stringify({ data: { bands: forecast(tempC), runs: [] } }),
    );
  const history = (): VerificationRecord[] =>
    JSON.parse(files.get(KEYS.verification) ?? '[]');
  return { storage, reads, archive, history };
};

describe('vérification des prévisions archivées', () => {
  it('juge chaque jour avec la prévision du bon matin', async () => {
    const { storage, archive, history } = setup();
    archive('2026-12-19', 5, -7);
    // La lecture de 5 h a échoué : celle de 6 h la remplace.
    archive('2026-12-20', 6, -4);
    await verifyForecasts({ storage, now: NOW, posts });
    expect(
      history().map((item) => [item.date, item.leadDays, item.error]),
    ).toEqual([
      ['2026-12-19', 0, -2],
      ['2026-12-20', 0, 1],
      ['2026-12-20', 1, -2],
    ]);
    expect(await recentVerification(storage, NOW)).toEqual([
      { leadDays: 0, metric: 'tempC', count: 2, meanError: 1.5, bias: -0.5 },
      { leadDays: 1, metric: 'tempC', count: 1, meanError: 2, bias: -2 },
    ]);
  });

  it('ne refait pas un jour déjà vérifié et n’ouvre une archive qu’une fois', async () => {
    const { storage, reads, archive, history } = setup();
    archive('2026-12-19', 5, -7);
    await verifyForecasts({ storage, now: NOW, posts });
    const key = KEYS.raw('open-meteo', '2026-12-19', 5);
    expect(reads.filter((item) => item === key)).toHaveLength(1);
    const before = history();
    await verifyForecasts({ storage, now: NOW, posts });
    expect(history()).toEqual(before);
    expect(reads.filter((item) => item === key)).toHaveLength(1);
  });

  it('n’écrit rien sans archive', async () => {
    const { storage, history } = setup();
    await verifyForecasts({ storage, now: NOW, posts });
    expect(history()).toEqual([]);
    expect(await recentVerification(storage, NOW)).toEqual([]);
  });
});

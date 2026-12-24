import { describe, expect, it } from 'vitest';
import { STATIONS_BY_ID } from '../stations';
import type { BandDay, HourlyInput, Practice } from '../types';
import { buildBandDays } from './daily';
import { confidenceFor, observedDepthAt } from './forecast';
import { scorePractice } from './score';
import {
  SNOW_PARAMS,
  simulateSnowpack,
  snowFraction,
  snowRatio,
} from './snowpack';
import { dayWeather } from './weather';

const pad = (value: number): string => String(value).padStart(2, '0');
const isDay = (hour: number): boolean => hour >= 8 && hour < 17;

type Weather = Partial<HourlyInput>;
/** Beau temps froid et sec. */
const SUNNY_COLD = (hour: number): Weather => ({
  tempC: isDay(hour) ? -4 : -8,
  wetBulbC: isDay(hour) ? -6 : -9,
  cloudPct: 0,
  cloudLowPct: 0,
  sunshineS: isDay(hour) ? 3600 : 0,
  swRadWm2: isDay(hour) ? 250 : 0,
});
/** Chute de neige froide sous un ciel bouché : le jour blanc. */
const SNOWING = (): Weather => ({
  tempC: -5,
  wetBulbC: -5.5,
  precipMm: 1,
  cloudPct: 100,
  cloudLowPct: 100,
  sunshineS: 0,
  swRadWm2: 40,
});
/** Premier jour de redoux : doux et sec au soleil, nuit claire et froide. */
const MILD_SUNNY = (hour: number): Weather => ({
  tempC: isDay(hour) ? 4 : -3,
  wetBulbC: isDay(hour) ? -1 : -4,
  cloudPct: 0,
  cloudLowPct: 0,
  sunshineS: isDay(hour) ? 3600 : 0,
  swRadWm2: isDay(hour) ? 250 : 0,
});
/** Redoux humide sous les nuages : pas de regel nocturne. */
const MILD_CLOUDY = (hour: number): Weather => ({
  tempC: isDay(hour) ? 5 : 2,
  wetBulbC: isDay(hour) ? 4 : 1.5,
  cloudPct: 100,
  cloudLowPct: 40,
  sunshineS: 0,
  swRadWm2: isDay(hour) ? 80 : 0,
});
const RAINING = (): Weather => ({ ...MILD_CLOUDY(12), precipMm: 1.5 });

/** Construit des heures contiguës à partir du 1er décembre, un temps par jour. */
const makeHours = (days: ((hour: number) => Weather)[]): HourlyInput[] =>
  days.flatMap((weather, day) =>
    Array.from({ length: 24 }, (_, hour) => ({
      time: `2026-12-${pad(day + 1)}T${pad(hour)}:00`,
      tempC: -5,
      wetBulbC: -6,
      precipMm: 0,
      windKmh: 10,
      gustKmh: 20,
      cloudPct: 0,
      cloudLowPct: 0,
      sunshineS: 0,
      swRadWm2: 0,
      freezingLevelM: 1000,
      ...weather(hour),
    })),
  );

describe('briques physiques', () => {
  it('sépare pluie et neige sur la température humide', () => {
    expect(snowFraction(-1)).toBe(1);
    expect(snowFraction(2)).toBe(0);
    expect(snowFraction(0.75)).toBeCloseTo(0.5);
  });

  it('réduit une chute prévue, pas une chute mesurée', () => {
    const forecast = makeHours([SNOWING]);
    const measured = forecast.map((hour) => ({
      ...hour,
      precipObserved: true,
    }));
    const total = (hours: HourlyInput[]): number =>
      simulateSnowpack(hours).reduce((sum, hour) => sum + hour.snowCm, 0);
    expect(total(forecast) / total(measured)).toBeCloseTo(
      SNOW_PARAMS.forecastSnowFactor,
    );
    // La pluie, elle, ne change pas.
    const rain = (hours: HourlyInput[]): number =>
      simulateSnowpack(hours).reduce((sum, hour) => sum + hour.rainMm, 0);
    expect(rain(makeHours([RAINING]))).toBeGreaterThan(0);
    expect(rain(makeHours([RAINING]))).toBeCloseTo(
      rain(
        makeHours([RAINING]).map((hour) => ({ ...hour, precipObserved: true })),
      ),
    );
  });

  it('donne une neige plus légère par temps froid', () => {
    expect(snowRatio(-10)).toBeGreaterThan(1.3);
    expect(snowRatio(0)).toBeLessThan(0.9);
  });
});

describe('simulateSnowpack', () => {
  it('accumule de la poudreuse par temps froid et la tasse ensuite', () => {
    const states = simulateSnowpack(
      makeHours([SNOWING, SUNNY_COLD, SUNNY_COLD]),
    );
    expect(states[23]!.powderCm).toBeGreaterThan(20);
    expect(states[71]!.powderCm).toBeLessThan(states[23]!.powderCm);
    expect(states[71]!.powderCm).toBeGreaterThan(10);
    expect(states[71]!.crust).toBe(false);
  });

  it('une neige froide résiste à un premier jour de redoux sec', () => {
    const states = simulateSnowpack(
      makeHours([SNOWING, SUNNY_COLD, MILD_SUNNY]),
    );
    expect(states[71]!.wetness).toBe(0);
    expect(states[48 + 15]!.powderCm).toBeGreaterThan(5);
  });

  it('un redoux humide sans regel mouille la neige', () => {
    const states = simulateSnowpack(
      makeHours([SNOWING, SUNNY_COLD, MILD_CLOUDY, MILD_CLOUDY]),
    );
    expect(states[95]!.wetness).toBeGreaterThan(0.3);
    expect(states[95]!.powderCm).toBe(0);
    expect(states[95]!.crust).toBe(false);
  });

  it('la pluie détruit la poudreuse, puis une nuit claire regèle la surface', () => {
    const states = simulateSnowpack(
      makeHours([SNOWING, RAINING, SUNNY_COLD, SUNNY_COLD]),
    );
    expect(states[47]!.powderCm).toBe(0);
    expect(states[47]!.wetness).toBeGreaterThan(0.3);
    expect(states[95]!.wetness).toBe(0);
    expect(states[95]!.crust).toBe(true);
  });

  it('une nouvelle chute recouvre la croûte', () => {
    const states = simulateSnowpack(
      makeHours([RAINING, SUNNY_COLD, SUNNY_COLD, SNOWING]),
    );
    expect(states[71]!.crust).toBe(true);
    expect(states[95]!.crust).toBe(false);
  });

  it('le vent fort travaille la neige fraîche', () => {
    const windy = (hour: number): Weather => ({
      ...SUNNY_COLD(hour),
      gustKmh: 90,
    });
    const states = simulateSnowpack(makeHours([SNOWING, windy]));
    expect(states[47]!.drift).toBeGreaterThan(0.5);
  });

  it('la hauteur de neige monte avec les chutes et baisse avec la pluie', () => {
    const states = simulateSnowpack(makeHours([SNOWING, RAINING]));
    expect(states[23]!.depthDeltaCm).toBeGreaterThan(10);
    expect(states[47]!.depthDeltaCm).toBeLessThan(states[23]!.depthDeltaCm);
  });
});

describe('dayWeather', () => {
  it('retient le meilleur créneau d’une journée changeante', () => {
    const hours = makeHours([
      (hour) => (hour >= 12 ? SUNNY_COLD(hour) : { ...SNOWING(), precipMm: 0 }),
    ]).slice(9, 16);
    const { score, bestWindow } = dayWeather('alpine', hours);
    expect(bestWindow).toEqual([12, 16]);
    expect(score).toBeGreaterThan(70);
  });

  it('le jour blanc pèse sur l’alpin bien plus que sur le nordique', () => {
    const hours = makeHours([SNOWING]).slice(9, 16);
    const alpine = dayWeather('alpine', hours).score;
    const nordic = dayWeather('nordic', hours).score;
    expect(alpine).toBeLessThan(35);
    expect(nordic).toBeGreaterThan(alpine + 10);
    // Mais il pèse aussi sur le nordique : relief et traces se lisent mal.
    expect(nordic).toBeLessThan(60);
  });
});

/**
 * Barème de la lumière, pratique par pratique, sur une neige parfaite : la
 * météo doit départager un grand soleil d'un jour blanc, y compris en
 * nordique où elle pèse moins.
 */
describe('barème de la lumière', () => {
  const sky = (weather: Weather) => (hour: number) => ({
    ...SUNNY_COLD(hour),
    ...(isDay(hour) ? weather : {}),
  });
  const HIGH_OVERCAST: Weather = { sunshineS: 0, cloudPct: 100 };
  const LOW_OVERCAST: Weather = {
    sunshineS: 0,
    cloudPct: 100,
    cloudLowPct: 100,
  };
  const IN_CLOUD: Weather = { ...LOW_OVERCAST, cloudLayer: 'in' };
  const station = STATIONS_BY_ID['chamrousse']!;
  const days = buildBandDays(
    2000,
    makeHours([
      SUNNY_COLD,
      SUNNY_COLD,
      sky(HIGH_OVERCAST),
      sky(LOW_OVERCAST),
      sky(IN_CLOUD),
      // Ciel bas avec une heure de soleil à midi.
      (hour) => (hour === 12 ? SUNNY_COLD(hour) : sky(LOW_OVERCAST)(hour)),
    ]),
    '2026-12-02',
    { cm: 100, date: '2026-12-01' },
  );
  const score = (day: number, practice: Practice): number => {
    const band = days[`2026-12-${pad(day)}`]!;
    return scorePractice({
      practice,
      station,
      date: '2026-12-20',
      leadDays: 3,
      bands: { low: band, high: band, nordic: band },
    })!.score;
  };

  it('la neige est la même tous les jours', () => {
    for (const day of [2, 3, 4, 5]) {
      expect(days[`2026-12-${pad(day)}`]!.surface).toBe('packed');
    }
  });

  it('au grand soleil, toutes les pratiques sont au maximum', () => {
    for (const practice of ['nordic', 'piste'] as const) {
      expect(score(2, practice)).toBeGreaterThanOrEqual(95);
    }
  });

  it('en alpin, le ciel bas fait perdre la moitié de la note', () => {
    expect(score(3, 'piste')).toBeGreaterThan(60);
    expect(score(3, 'piste')).toBeLessThan(75);
    expect(score(4, 'piste')).toBeLessThan(55);
    expect(score(5, 'piste')).toBeLessThan(55);
  });

  // Couleurs des notes : vert à partir de 75, vert clair de 60 à 74.
  it('en nordique, un ciel couvert haut reste vert', () => {
    expect(score(3, 'nordic')).toBeGreaterThanOrEqual(75);
    expect(score(3, 'nordic')).toBeLessThan(88);
  });

  it('en nordique, un jour blanc est vert clair, loin d’une belle journée', () => {
    // Une heure de soleil dans un ciel bas compte pour un quart d'une sortie
    // de quatre heures : la note remonte un peu, sans rejoindre un ciel haut.
    expect(score(6, 'nordic')).toBeLessThan(score(3, 'nordic'));
    expect(score(6, 'nordic')).toBeLessThanOrEqual(score(2, 'nordic') - 20);
    for (const day of [4, 5]) {
      expect(score(day, 'nordic')).toBeGreaterThanOrEqual(60);
      expect(score(day, 'nordic')).toBeLessThan(72);
      expect(score(day, 'nordic')).toBeLessThanOrEqual(score(2, 'nordic') - 25);
      // Le nordique reste la meilleure option par jour blanc.
      expect(score(day, 'nordic')).toBeGreaterThan(score(day, 'piste') + 10);
    }
  });
});

/**
 * Semaine de référence, calée sur l'analyse d'une vraie semaine à Chamrousse :
 * chute par mauvais temps, grand beau, redoux sec, redoux humide, pluie.
 */
describe('semaine de référence', () => {
  const station = STATIONS_BY_ID['chamrousse']!;
  // Une semaine vécue : ce qui est tombé, et non ce qui était prévu.
  const hours = makeHours([
    SUNNY_COLD,
    SNOWING,
    SUNNY_COLD,
    MILD_SUNNY,
    MILD_CLOUDY,
    MILD_CLOUDY,
    RAINING,
    (hour) => ({ ...SUNNY_COLD(hour), gustKmh: 100 }),
  ]).map((hour) => ({ ...hour, precipObserved: true }));
  const days = buildBandDays(2000, hours, '2026-12-02', {
    cm: 100,
    date: '2026-12-01',
  });
  const score = (day: number, practice: Practice): number => {
    const date = `2026-12-${pad(day)}`;
    const band = days[date]!;
    return scorePractice({
      practice,
      station,
      date: '2026-12-20',
      leadDays: 3,
      bands: { low: band, high: band, nordic: band },
    })!.score;
  };

  it('pendant la chute, le jour blanc rend l’alpin médiocre', () => {
    expect(days['2026-12-02']!.surface).toBe('powder');
    expect(score(2, 'piste')).toBeLessThan(60);
    expect(score(2, 'nordic')).toBeGreaterThan(score(2, 'piste'));
  });

  it('au soleil après la chute, c’est le meilleur jour et la poudreuse passe devant', () => {
    expect(score(3, 'powder')).toBeGreaterThanOrEqual(90);
    expect(score(3, 'powder')).toBeGreaterThan(score(3, 'piste'));
    expect(score(3, 'powder')).toBeGreaterThan(score(3, 'nordic'));
    expect(score(3, 'piste')).toBeGreaterThan(85);
    expect(score(3, 'nordic')).toBeGreaterThan(85);
  });

  it('le premier jour de redoux, au soleil après une nuit froide, reste excellent', () => {
    expect(score(4, 'piste')).toBeGreaterThan(85);
    expect(score(4, 'nordic')).toBeGreaterThan(80);
  });

  it('sans regel et sous les nuages, les notes deviennent moyennes et le nordique souffre le plus', () => {
    expect(days['2026-12-06']!.surface).toBe('wet');
    expect(score(6, 'piste')).toBeGreaterThan(30);
    expect(score(6, 'piste')).toBeLessThan(60);
    expect(score(6, 'nordic')).toBeLessThan(score(6, 'piste'));
    expect(score(6, 'powder')).toBeLessThan(10);
  });

  it('la pluie donne des notes très basses partout', () => {
    expect(days['2026-12-07']!.surface).toBe('rain');
    for (const practice of ['nordic', 'piste', 'powder'] as const) {
      expect(score(7, practice)).toBeLessThanOrEqual(25);
    }
  });

  it('la tempête ferme l’alpin', () => {
    expect(score(8, 'piste')).toBeLessThanOrEqual(20);
    expect(score(8, 'powder')).toBeLessThanOrEqual(20);
  });

  it('suit la hauteur de neige à partir de la mesure', () => {
    expect(days['2026-12-03']!.depthCm).toBeGreaterThan(108);
    expect(days['2026-12-08']!.depthCm).toBeLessThan(
      days['2026-12-03']!.depthCm!,
    );
  });
});

describe('scorePractice', () => {
  const band = (overrides: Partial<BandDay>): BandDay => ({
    altM: 2000,
    surface: 'packed',
    powderCm: 0,
    drift: 0,
    wetness: 0,
    snow24hCm: 0,
    snow72hCm: 0,
    snowDayCm: 0,
    rainDayMm: 0,
    precipDayMm: 0,
    tMinNightC: -8,
    tMaxDayC: -2,
    tMeanDayC: -4,
    gustMaxKmh: 15,
    windMeanKmh: 8,
    sunFrac: 1,
    depthCm: 120,
    freezingLevelM: 1200,
    weather: { alpine: 95, nordic: 95 },
    bestWindow: { alpine: [9, 13], nordic: [9, 13] },
    modelsDisagree: false,
    ...overrides,
  });
  const station = STATIONS_BY_ID['chamrousse']!;
  const score = (
    practice: Practice,
    overrides: Partial<BandDay>,
    extra: Partial<Parameters<typeof scorePractice>[0]> = {},
  ) => {
    const day = band(overrides);
    return scorePractice({
      practice,
      station,
      date: '2026-12-20',
      leadDays: 0,
      bands: { low: day, high: day, nordic: day },
      ...extra,
    })!;
  };

  it('sans neige au sol, toutes les notes sont très basses', () => {
    for (const practice of ['nordic', 'piste', 'powder'] as const) {
      expect(score(practice, { depthCm: 5 }).score).toBeLessThan(45);
    }
    expect(score('nordic', { depthCm: 5 }).score).toBeLessThan(15);
  });

  it('avant l’ouverture, l’alpin est à zéro mais pas le nordique', () => {
    expect(score('piste', {}, { date: '2026-12-01' }).score).toBe(0);
    expect(score('nordic', {}, { date: '2026-12-01' }).score).toBeGreaterThan(
      85,
    );
  });

  it('un risque d’avalanche fort fait chuter la poudreuse', () => {
    const fresh = { surface: 'powder', powderCm: 40 } as const;
    const observation = {
      source: 'skipass',
      fetchedAt: '',
      date: '2026-12-20',
      avalancheRisk: { min: 3, max: 4 },
    };
    const safe = score('powder', fresh).score;
    const risky = score('powder', fresh, { observation });
    expect(risky.score).toBeLessThan(safe * 0.7);
    expect(risky.warnings.join(' ')).toContain('4/5');
  });

  it('un domaine peu ouvert pèse sur la piste aujourd’hui, pas dans cinq jours', () => {
    const observation = {
      source: 'skipass',
      fetchedAt: '',
      date: '2026-12-20',
      openPct: 20,
    };
    const full = score('piste', {}).score;
    expect(score('piste', {}, { observation }).score).toBeLessThan(full - 10);
    expect(score('piste', {}, { observation, leadDays: 5 }).score).toBe(full);
  });

  it('ignore une pratique que la station ne propose pas', () => {
    expect(
      scorePractice({
        practice: 'piste',
        station: STATIONS_BY_ID['bessans']!,
        date: '2026-12-20',
        leadDays: 0,
        bands: { nordic: band({}) },
      }),
    ).toBeUndefined();
  });
});

describe('outils de prévision', () => {
  it('interpole la hauteur mesurée selon l’altitude', () => {
    const observation = {
      source: 'skipass',
      fetchedAt: '',
      date: '2026-12-19',
      depthTopCm: 85,
      altTopM: 2250,
      depthBottomCm: 35,
      altBottomM: 1420,
    };
    expect(observedDepthAt(2250, observation)?.cm).toBe(85);
    expect(observedDepthAt(1000, observation)?.cm).toBe(35);
    expect(observedDepthAt(1835, observation)?.cm).toBeCloseTo(60);
    expect(observedDepthAt(1835, undefined)).toBeUndefined();
  });

  it('abaisse la fiabilité quand les modèles divergent', () => {
    expect(confidenceFor(1)).toBe('high');
    expect(confidenceFor(1, true)).toBe('medium');
    expect(confidenceFor(12, true)).toBe('trend');
  });
});

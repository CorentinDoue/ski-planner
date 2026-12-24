import { describe, expect, it } from 'vitest';
import type { HourlyInput, WeatherPostSeries } from '../types';
import { cloudLayerAt } from './clouds';
import { buildBandDays } from './daily';
import { applyObservedWeather, wetBulbFrom } from './observed';
import { lightIndex } from './weather';

const pad = (value: number): string => String(value).padStart(2, '0');

const makeHours = (
  days: number,
  at: (day: number, hour: number) => Partial<HourlyInput> = () => ({}),
): HourlyInput[] =>
  Array.from({ length: days * 24 }, (_, index) => {
    const day = Math.floor(index / 24);
    const hour = index % 24;
    const daylight = hour >= 8 && hour < 17;
    return {
      time: `2026-12-${pad(day + 1)}T${pad(hour)}:00`,
      tempC: -5,
      wetBulbC: -6,
      precipMm: 0,
      windKmh: 10,
      gustKmh: 20,
      cloudPct: 0,
      cloudLowPct: 0,
      sunshineS: daylight ? 3600 : 0,
      swRadWm2: daylight ? 250 : 0,
      freezingLevelM: 1000,
      ...at(day, hour),
    };
  });

describe('créneaux de la journée', () => {
  const overcast = {
    cloudPct: 100,
    cloudLowPct: 100,
    sunshineS: 0,
    swRadWm2: 40,
  };

  it('détaille matin, midi et après-midi pour les trois premiers jours seulement', () => {
    const days = buildBandDays(2000, makeHours(6), '2026-12-02');
    expect(days['2026-12-02']!.slots?.map((slot) => slot.window)).toEqual([
      [8, 11],
      [11, 14],
      [14, 17],
    ]);
    expect(days['2026-12-04']!.slots).toHaveLength(3);
    expect(days['2026-12-05']!.slots).toBeUndefined();
  });

  it('distingue une matinée bouchée d’un après-midi dégagé', () => {
    const hours = makeHours(2, (day, hour) =>
      day === 1 && hour < 13 ? overcast : {},
    );
    const [morning, , afternoon] = buildBandDays(2000, hours, '2026-12-02')[
      '2026-12-02'
    ]!.slots!;
    expect(morning!.weather.alpine).toBeLessThan(45);
    expect(afternoon!.weather.alpine).toBeGreaterThan(90);
  });

  it('ne dit « dans les nuages » que si la plupart des heures le sont', () => {
    const layers: Record<number, HourlyInput['cloudLayer']> = {
      // Matin : deux heures sur trois dans la couche.
      8: 'in',
      9: 'in',
      10: 'below',
      // Midi : une heure dans la couche, une dessous, une sans profil.
      11: 'in',
      13: 'below',
    };
    const hours = makeHours(2, (day, hour) => {
      const cloudLayer = day === 1 ? layers[hour] : undefined;
      return cloudLayer ? { cloudLayer } : {};
    });
    const [morning, noon] = buildBandDays(2000, hours, '2026-12-02')[
      '2026-12-02'
    ]!.slots!;
    expect(morning!.cloudLayer).toBe('in');
    expect(noon!.cloudLayer).toBeUndefined();
  });

  it('une pluie l’après-midi ne condamne pas la matinée', () => {
    const hours = makeHours(2, (day, hour) =>
      day === 1 && hour >= 14
        ? { ...overcast, precipMm: 1, tempC: 3, wetBulbC: 2.5 }
        : {},
    );
    const [morning, , afternoon] = buildBandDays(2000, hours, '2026-12-02')[
      '2026-12-02'
    ]!.slots!;
    expect(morning!.surface).toBe('packed');
    expect(afternoon!.surface).toBe('rain');
  });
});

describe('position par rapport aux nuages', () => {
  // Stratus entre 1 300 et 1 900 m, ciel clair au-dessus.
  const seaOfClouds = [
    { heightM: 900, coverPct: 20 },
    { heightM: 1350, coverPct: 100 },
    { heightM: 1850, coverPct: 90 },
    { heightM: 2350, coverPct: 0 },
    { heightM: 2900, coverPct: 0 },
  ];

  it('situe une altitude au-dessus, dans ou sous la couche', () => {
    expect(cloudLayerAt(seaOfClouds, 2400)).toBe('above');
    expect(cloudLayerAt(seaOfClouds, 1600)).toBe('in');
    expect(cloudLayerAt(seaOfClouds, 800)).toBe('below');
  });

  it('reconnaît un ciel dégagé et s’abstient sans profil', () => {
    const clear = seaOfClouds.map((level) => ({ ...level, coverPct: 5 }));
    expect(cloudLayerAt(clear, 2000)).toBe('clear');
    expect(cloudLayerAt([], 2000)).toBeUndefined();
  });

  it('au-dessus de la mer de nuages on est au soleil, dedans on ne voit rien', () => {
    const [hour] = makeHours(1, () => ({
      cloudPct: 100,
      cloudLowPct: 100,
      sunshineS: 0,
    }));
    expect(lightIndex({ ...hour!, cloudLayer: 'above' })).toBeGreaterThan(0.8);
    expect(lightIndex({ ...hour!, cloudLayer: 'in' })).toBeLessThan(0.15);
  });
});

describe('relevés réels', () => {
  const posts: WeatherPostSeries[] = [
    {
      id: 'bas',
      name: 'Poste bas',
      altM: 1700,
      hours: [
        {
          time: '2026-12-01T10:00',
          tempC: 2,
          humidityPct: 90,
          precipMm: 4,
          windKmh: 30,
          gustKmh: 55,
        },
      ],
    },
    {
      id: 'haut',
      name: 'Nivôse',
      altM: 2200,
      hours: [{ time: '2026-12-01T10:00', tempC: -2, humidityPct: 95 }],
    },
  ];

  it('calcule une température humide plus basse quand l’air est sec', () => {
    expect(wetBulbFrom(2, 95)).toBeGreaterThan(wetBulbFrom(2, 40) + 2);
    expect(wetBulbFrom(-5, 90)).toBeLessThan(-5);
  });

  it('prend chaque grandeur au poste le plus proche en altitude qui la mesure', () => {
    const merged = applyObservedWeather(makeHours(1), posts, 2100);
    const hour = merged.find((item) => item.time === '2026-12-01T10:00')!;
    // Température de la Nivôse (2 200 m), ramenée à 2 100 m.
    expect(hour.tempC).toBeGreaterThan(-1.6);
    expect(hour.tempC).toBeLessThan(-1.3);
    // La Nivôse ne mesure ni pluie ni vent : repli sur le poste bas.
    expect(hour.precipMm).toBe(4);
    expect(hour.precipObserved).toBe(true);
    expect(hour.gustKmh).toBe(55);
    expect(hour.observed).toBe(true);
  });

  it('laisse le modèle intact là où il n’y a pas de relevé', () => {
    const merged = applyObservedWeather(makeHours(1), posts, 2100);
    const hour = merged.find((item) => item.time === '2026-12-01T11:00')!;
    expect(hour.tempC).toBe(-5);
    expect(hour.observed).toBeUndefined();
  });

  it('une pluie réellement mesurée corrige un modèle qui voyait de la neige', () => {
    const rainy: WeatherPostSeries[] = [
      {
        id: 'p',
        name: 'Poste',
        altM: 2000,
        hours: Array.from({ length: 6 }, (_, index) => ({
          time: `2026-12-01T${pad(10 + index)}:00`,
          tempC: 3,
          humidityPct: 98,
          precipMm: 2,
        })),
      },
    ];
    const modelled = makeHours(2, (day, hour) =>
      day === 0 && hour >= 10 && hour < 16 ? { precipMm: 3 } : {},
    );
    const withModel = buildBandDays(2000, modelled, '2026-12-02');
    const withObs = buildBandDays(
      2000,
      applyObservedWeather(modelled, rainy, 2000),
      '2026-12-02',
    );
    expect(withModel['2026-12-02']!.surface).toBe('powder');
    expect(withObs['2026-12-02']!.surface).toBe('hard');
  });
});

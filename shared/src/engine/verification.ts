import type { WeatherPostSeries } from '../types';
import type { StationBandWeather } from './forecast';
import { LAPSE_RATE } from './observed';
import { simulateSnowpack } from './snowpack';

/**
 * Vérification des prévisions : ce qui était annoncé, comparé à ce que les
 * postes météo ont mesuré. Sert à juger les réglages du moteur, pas à noter
 * une journée : aucune des trois pratiques n'en dépend.
 */
export const VERIFICATION = {
  /** Échéances vérifiées : le jour même, le lendemain, le surlendemain. */
  leadDays: [0, 1, 2],
  /** Écart d'altitude maximal entre un poste et la tranche comparée (m). */
  maxAltGapM: 300,
  /** Heures de ski, pour la température et les rafales. */
  dayHours: [8, 17],
  /** Heures où le relief fait le moins d'ombre aux postes, pour le soleil. */
  sunHours: [10, 15],
  /** Neige : jours où il en était annoncé ou mesuré au moins autant (cm). */
  minSnowCm: 3,
  /** Au-dessus de cette température (°C), la hauteur baisse aussi par fonte. */
  maxTempForSnowC: 1,
  /** Jours d'historique conservés. */
  historyDays: 400,
} as const;

export type VerifiedMetric =
  'tempC' | 'gustKmh' | 'sunPct' | 'precipMm' | 'snowCm';

/** Écarts d'une journée, tous postes confondus. Des sommes, pour s'additionner. */
export interface VerificationRecord {
  date: string;
  leadDays: number;
  metric: VerifiedMetric;
  /** Nombre de postes comparés */
  count: number;
  /** Somme des écarts (annoncé moins mesuré) */
  error: number;
  /** Somme des écarts sans leur signe */
  absError: number;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;
const sum = (values: number[]): number =>
  values.reduce((total, value) => total + value, 0);

/** Valeurs d'une plage d'heures, ou `undefined` s'il en manque une seule. */
const complete = (
  values: (number | undefined)[],
  [from, to]: readonly [number, number],
): number[] | undefined => {
  const slice = values.slice(from, to);
  return slice.length === to - from &&
    slice.every((value) => value !== undefined)
    ? (slice as number[])
    : undefined;
};

/**
 * Neige tombée d'après la hauteur mesurée : somme des hausses par pas de six
 * heures, chaque point étant la médiane de trois heures (le capteur saute).
 */
export const measuredSnowfall = (
  depths: (number | undefined)[],
): number | undefined => {
  const points: number[] = [];
  for (const start of [0, 5, 11, 17, 21]) {
    const around = depths
      .slice(start, start + 3)
      .filter((value): value is number => value !== undefined)
      .sort((a, b) => a - b);
    if (around.length < 2) return undefined;
    points.push(around[Math.floor(around.length / 2)] as number);
  }
  return sum(
    points.slice(1).map((cm, i) => Math.max(0, cm - (points[i] as number))),
  );
};

/** Pour chaque poste, la tranche de station la plus proche en altitude. */
const pairPosts = (
  forecast: StationBandWeather[],
  posts: Record<string, WeatherPostSeries[]>,
): { post: WeatherPostSeries; band: StationBandWeather }[] => {
  const pairs = new Map<
    string,
    { post: WeatherPostSeries; band: StationBandWeather; gap: number }
  >();
  for (const band of forecast) {
    for (const post of posts[band.stationId] ?? []) {
      const gap = Math.abs(post.altM - band.altM);
      if (gap > VERIFICATION.maxAltGapM) continue;
      const known = pairs.get(post.id);
      if (!known || gap < known.gap) pairs.set(post.id, { post, band, gap });
    }
  }
  return [...pairs.values()];
};

/** Compare une journée annoncée aux relevés. Un poste ne compte qu'une fois. */
export const verifyDay = (args: {
  date: string;
  leadDays: number;
  forecast: StationBandWeather[];
  posts: Record<string, WeatherPostSeries[]>;
}): VerificationRecord[] => {
  const { date, leadDays, forecast, posts } = args;
  const { dayHours, sunHours } = VERIFICATION;
  const totals = new Map<VerifiedMetric, VerificationRecord>();
  const add = (metric: VerifiedMetric, error: number, absError: number) => {
    const record = totals.get(metric) ?? {
      date,
      leadDays,
      metric,
      count: 0,
      error: 0,
      absError: 0,
    };
    record.count += 1;
    record.error += error;
    record.absError += absError;
    totals.set(metric, record);
  };
  const addGap = (metric: VerifiedMetric, gap: number) =>
    add(metric, gap, Math.abs(gap));

  for (const { post, band } of pairPosts(forecast, posts)) {
    const start = band.hours.findIndex((hour) => hour.time === `${date}T00:00`);
    const planned = start < 0 ? [] : band.hours.slice(start, start + 24);
    if (planned.length < 24) continue;
    const byTime = new Map(post.hours.map((hour) => [hour.time, hour]));
    const real = planned.map((hour) => byTime.get(hour.time));

    const temps = real.map((hour) => hour?.tempC);
    const dayTemps = complete(temps, dayHours);
    if (dayTemps) {
      // Relevé ramené à l'altitude de la tranche, comme pour les jours écoulés.
      const shift = LAPSE_RATE * (band.altM - post.altM);
      const gaps = dayTemps.map(
        (tempC, i) => (planned[dayHours[0] + i]?.tempC ?? 0) - (tempC - shift),
      );
      add(
        'tempC',
        sum(gaps) / gaps.length,
        sum(gaps.map(Math.abs)) / gaps.length,
      );
    }

    const gusts = complete(
      real.map((hour) => hour?.gustKmh),
      dayHours,
    );
    if (gusts) {
      const announced = planned.slice(...dayHours).map((hour) => hour.gustKmh);
      addGap('gustKmh', Math.max(...announced) - Math.max(...gusts));
    }

    const sun = complete(
      real.map((hour) => hour?.sunshineS),
      sunHours,
    );
    if (sun) {
      const announced = planned
        .slice(...sunHours)
        .map((hour) => hour.sunshineS);
      addGap('sunPct', (100 * (sum(announced) - sum(sun))) / sun.length / 3600);
    }

    const precip = complete(
      real.map((hour) => hour?.precipMm),
      [0, 24],
    );
    if (precip) {
      addGap(
        'precipMm',
        sum(planned.map((hour) => hour.precipMm)) - sum(precip),
      );
    }

    const allTemps = complete(temps, [0, 24]);
    const fallen = measuredSnowfall(real.map((hour) => hour?.snowDepthCm));
    if (
      fallen !== undefined &&
      allTemps &&
      Math.max(...allTemps) < VERIFICATION.maxTempForSnowC
    ) {
      const announced = sum(simulateSnowpack(planned).map((h) => h.snowCm));
      if (Math.max(announced, fallen) >= VERIFICATION.minSnowCm) {
        addGap('snowCm', announced - fallen);
      }
    }
  }
  return [...totals.values()].map((record) => ({
    ...record,
    error: round2(record.error),
    absError: round2(record.absError),
  }));
};

/** Erreur moyenne d'une grandeur à une échéance. */
export interface VerificationSummary {
  leadDays: number;
  metric: VerifiedMetric;
  /** Nombre de comparaisons (jours × postes) */
  count: number;
  meanError: number;
  /** Écart moyen avec son signe : positif quand on en annonce trop */
  bias: number;
}

/** Résume l'historique à partir d'une date, par grandeur et par échéance. */
export const summarizeVerification = (
  records: VerificationRecord[],
  fromDate: string,
): VerificationSummary[] => {
  const groups = new Map<string, VerificationRecord>();
  for (const record of records) {
    if (record.date < fromDate) continue;
    const key = `${record.metric}/${record.leadDays}`;
    const group = groups.get(key);
    if (!group) groups.set(key, { ...record });
    else {
      group.count += record.count;
      group.error += record.error;
      group.absError += record.absError;
    }
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, { leadDays, metric, count, error, absError }]) => ({
      leadDays,
      metric,
      count,
      meanError: round2(absError / count),
      bias: round2(error / count),
    }));
};

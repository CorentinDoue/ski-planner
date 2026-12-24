import {
  SKY_KINDS,
  type HourWindow,
  type MapGrid,
  type SnowMap,
  type SnowMapSlot,
  type SnowPoint,
} from '../types';
import { daysBetween } from '../time';
import { SKI_DAY, SLOTS, SLOT_DAYS } from './daily';
import { MAP_MASK } from './mapMask';
import { skyFromCode, skyFromTotals } from './sky';

/**
 * Emprise de la carte : du Dévoluy et de l'Embrunais au Chablais, du Bugey à
 * la frontière italienne, en mailles d'environ 2,5 km. Seules les mailles de
 * montagne proches d'une station sont calculées (`MAP_MASK`) : c'est ce que
 * permet le quota gratuit d'Open-Meteo avec deux lectures par jour.
 */
export const MAP_GRID: MapGrid = {
  lat0: 44.5,
  lon0: 5.45,
  dLat: 0.0225,
  dLon: 0.032,
  rows: 81,
  cols: 52,
  mask: MAP_MASK,
};

/** Centres des mailles calculées, dans l'ordre des tableaux de la carte. */
export const gridPoints = (grid: MapGrid): { lat: number; lon: number }[] =>
  Array.from({ length: grid.rows * grid.cols }, (_, index) => index)
    .filter((index) => {
      const row = grid.mask?.[Math.floor(index / grid.cols)];
      return !grid.mask || row?.[index % grid.cols] === '1';
    })
    .map((index) => ({
      lat:
        Math.round(
          (grid.lat0 + Math.floor(index / grid.cols) * grid.dLat) * 10000,
        ) / 10000,
      lon:
        Math.round((grid.lon0 + (index % grid.cols) * grid.dLon) * 1000) / 1000,
    }));

const distanceKm = (
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number => {
  const dLat = (a.lat - b.lat) * 111;
  const dLon = (a.lon - b.lon) * 111 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLon);
};

/** Réglages de l'estimation de la hauteur de neige entre les points de mesure. */
export const DEPTH_ESTIMATE = {
  /** Portée de l'influence d'une mesure (km) */
  rangeKm: 30,
  /** Poids cumulé minimal pour se fier aux mesures voisines */
  minWeight: 1.2,
  /** Au-delà du plus haut point mesuré, on n'extrapole que de cette hauteur (m) */
  maxExtrapolationM: 300,
};

interface Fit {
  slope: number;
  intercept: number;
  weight: number;
}

/** Droite hauteur = f(altitude), ajustée par moindres carrés pondérés. */
const fitDepth = (points: SnowPoint[], weights: number[]): Fit | undefined => {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (total <= 0) return undefined;
  const meanAlt =
    points.reduce((sum, point, i) => sum + point.altM * (weights[i] ?? 0), 0) /
    total;
  const meanDepth =
    points.reduce(
      (sum, point, i) => sum + point.depthCm * (weights[i] ?? 0),
      0,
    ) / total;
  let covariance = 0;
  let variance = 0;
  points.forEach((point, i) => {
    const weight = weights[i] ?? 0;
    covariance += weight * (point.altM - meanAlt) * (point.depthCm - meanDepth);
    variance += weight * (point.altM - meanAlt) ** 2;
  });
  // Sans étagement en altitude, la pente n'est pas mesurable.
  if (variance / total < 150 ** 2) return undefined;
  const slope = covariance / variance;
  return { slope, intercept: meanDepth - slope * meanAlt, weight: total };
};

/**
 * Estime la hauteur de neige au sol en un lieu et à une altitude, d'après les
 * mesures voisines : la neige croît avec l'altitude, et cette relation est
 * ajustée localement (les mesures proches pèsent plus). Renvoie `undefined`
 * s'il n'y a pas assez de mesures autour.
 */
export const estimateDepth = (
  points: SnowPoint[],
  place: { lat: number; lon: number },
  altM: number,
): number | undefined => {
  if (points.length < 3) return undefined;
  const { rangeKm, minWeight, maxExtrapolationM } = DEPTH_ESTIMATE;
  const weights = points.map((point) =>
    Math.exp(-((distanceKm(point, place) / rangeKm) ** 2)),
  );
  const local = fitDepth(points, weights);
  const regional = fitDepth(
    points,
    points.map(() => 1),
  );
  const fit =
    local && local.weight >= minWeight && local.slope >= 0 ? local : regional;
  if (!fit || fit.slope < 0) return undefined;
  if (fit === regional && Math.max(...weights) < 0.05) return undefined;
  const highest = Math.max(...points.map((point) => point.altM));
  const alt = Math.min(altM, highest + maxExtrapolationM);
  return Math.max(0, Math.round(fit.intercept + fit.slope * alt));
};

/** Cumuls d'une fenêtre horaire d'un jour, par maille. */
export interface GridWindow {
  window: HourWindow;
  snowCm: number[];
  rainMm: number[];
  precipMm: number[];
  sunFrac: number[];
}

/** Prévisions journalières du modèle sur chaque maille de la grille. */
export interface GridWeather {
  elevM: number[];
  days: {
    date: string;
    snowfallCm: number[];
    /** Relevés antérieurs seulement : repli quand `windows` manque. */
    weatherCode?: number[];
    sunFrac?: number[];
    /**
     * Journée de ski (8 h–17 h) puis ses trois créneaux, d'après les
     * prévisions horaires. Absent des relevés antérieurs.
     */
    windows?: GridWindow[];
  }[];
}

/** Série horaire d'une maille (heure de Paris, `YYYY-MM-DDTHH:00`). */
export interface HourlyCell {
  time: string[];
  snowCm: (number | null)[];
  rainMm: (number | null)[];
  precipMm: (number | null)[];
  sunshineS: (number | null)[];
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

/**
 * Cumule les heures d'une fenêtre pour chaque maille, avec la même convention
 * que les stations : la fenêtre [8, 11] prend les heures 8, 9 et 10. Renvoie
 * `undefined` si une heure manque pour une maille.
 */
export const gridWindow = (
  cells: HourlyCell[],
  date: string,
  window: HourWindow,
): GridWindow | undefined => {
  const [from, to] = window;
  const hours = to - from;
  const result: GridWindow = {
    window,
    snowCm: [],
    rainMm: [],
    precipMm: [],
    sunFrac: [],
  };
  for (const cell of cells) {
    const start = cell.time.indexOf(
      `${date}T${String(from).padStart(2, '0')}:00`,
    );
    if (start < 0 || start + hours > cell.time.length) return undefined;
    const total = (series: (number | null)[]): number =>
      series
        .slice(start, start + hours)
        .reduce<number>((sum, value) => sum + (value ?? 0), 0);
    result.snowCm.push(round1(total(cell.snowCm)));
    result.rainMm.push(round1(total(cell.rainMm)));
    result.precipMm.push(round1(total(cell.precipMm)));
    result.sunFrac.push(
      Math.round(Math.min(1, total(cell.sunshineS) / (hours * 3600)) * 100) /
        100,
    );
  }
  return result;
};

/** Fenêtres d'un jour : la journée de ski, puis ses créneaux. */
export const MAP_WINDOWS: HourWindow[] = [SKI_DAY, ...SLOTS];

const skyIndexes = (source: GridWindow): number[] =>
  source.snowCm.map((snowCm, cell) =>
    SKY_KINDS.indexOf(
      skyFromTotals({
        snowCm,
        rainMm: source.rainMm[cell] ?? 0,
        precipMm: source.precipMm[cell] ?? 0,
        sunFrac: source.sunFrac[cell] ?? 0,
        hours: source.window[1] - source.window[0],
      }),
    ),
  );

const sameWindow = (a: HourWindow, b: HourWindow): boolean =>
  a[0] === b[0] && a[1] === b[1];

/** Jours de chute cumulés dans la couche « neige fraîche ». */
const FRESH_DAYS = 3;

/** Assemble les couches de la carte à partir de `today`. */
export const buildSnowMap = (args: {
  grid: MapGrid;
  weather: GridWeather;
  points: SnowPoint[];
  today: string;
  now: Date;
}): SnowMap => {
  const { grid, weather, points, today } = args;
  const cells = gridPoints(grid);
  const days = weather.days.flatMap((day, index) => {
    if (day.date < today) return [];
    const window = weather.days.slice(
      Math.max(0, index - FRESH_DAYS + 1),
      index + 1,
    );
    const find = (wanted: HourWindow): GridWindow | undefined =>
      day.windows?.find((item) => sameWindow(item.window, wanted));
    // Le ciel du jour porte sur les heures de ski, comme celui des stations :
    // une chute nocturne ne fait pas d'une journée de soleil une journée de neige.
    const skiDay = find(SKI_DAY);
    const slots: SnowMapSlot[] = [];
    if (daysBetween(today, day.date) < SLOT_DAYS) {
      for (const wanted of SLOTS) {
        const slot = find(wanted);
        if (!slot) break;
        slots.push({
          window: wanted,
          snowCm: slot.snowCm.map((value) => Math.round(value)),
          sky: skyIndexes(slot),
        });
      }
    }
    return [
      {
        date: day.date,
        freshCm: cells.map((_, cell) =>
          Math.round(
            window.reduce((sum, item) => sum + (item.snowfallCm[cell] ?? 0), 0),
          ),
        ),
        sky: skiDay
          ? skyIndexes(skiDay)
          : cells.map((_, cell) =>
              SKY_KINDS.indexOf(
                skyFromCode(
                  day.weatherCode?.[cell] ?? 3,
                  day.sunFrac?.[cell] ?? 0,
                ),
              ),
            ),
        ...(slots.length === SLOTS.length ? { slots } : {}),
      },
    ];
  });
  return {
    generatedAt: args.now.toISOString(),
    today,
    grid,
    elevM: weather.elevM.map((value) => Math.round(value)),
    depthCm: cells.map(
      (cell, index) =>
        estimateDepth(points, cell, weather.elevM[index] ?? 0) ?? 0,
    ),
    days,
    points,
  };
};

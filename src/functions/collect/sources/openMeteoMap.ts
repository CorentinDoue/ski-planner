import {
  MAP_GRID,
  MAP_WINDOWS,
  gridPoints,
  gridWindow,
  sunshineFromRadiation,
  type GridWeather,
  type HourlyCell,
} from '@ou-skier/shared';

const ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
/**
 * Variables horaires, d'où tout est déduit : cumuls du jour, heures de ski et
 * créneaux, sur les mêmes heures que ceux des stations.
 */
export const MAP_HOURLY = [
  'snowfall',
  'rain',
  'precipitation',
  'shortwave_radiation',
  'terrestrial_radiation',
] as const;
/** Neige et pluie : le meilleur modèle disponible par maille. */
const SNOW_MODEL = 'best_match';
/**
 * Soleil : ICON. Le meilleur modèle est ici celui de Météo-France, dont le
 * rayonnement est trop fort (voir `SUN_MODELS` dans `openMeteo.ts`).
 */
const SUN_MODEL = 'icon_seamless';
/**
 * Open-Meteo compte un appel par point jusqu'à dix variables, chaque modèle
 * comptant les siennes : cinq variables et deux modèles, pas une de plus.
 * Au-delà, la carte dépasserait le quota du jour.
 */
export const MAP_MODELS = [SNOW_MODEL, SUN_MODEL] as const;
const MAX_POINTS_PER_REQUEST = 100;
/**
 * Open-Meteo compte chaque point comme un appel et en accepte 600 par minute :
 * au-delà de quelques requêtes, on les espace.
 */
const PAUSE_MS = 11_000;
const CHUNKS_WITHOUT_PAUSE = 5;
/** Deux jours passés pour le cumul de neige fraîche du premier jour affiché. */
const PAST_DAYS = 2;
const FORECAST_DAYS = 7;

interface MapLocation {
  elevation: number;
  hourly: { time: string[] } & Record<string, (number | null)[]>;
}

/** Série d'une maille : neige et pluie d'un modèle, soleil de l'autre. */
export const toHourlyCell = ({ hourly }: MapLocation): HourlyCell => {
  const series = (
    variable: (typeof MAP_HOURLY)[number],
    model: (typeof MAP_MODELS)[number],
  ): (number | null)[] => hourly[`${variable}_${model}`] ?? [];
  const sunshineAt = (
    model: (typeof MAP_MODELS)[number],
    index: number,
  ): number | null => {
    const ground = series('shortwave_radiation', model)[index] ?? null;
    const top = series('terrestrial_radiation', model)[index] ?? null;
    return ground === null || top === null
      ? null
      : sunshineFromRadiation(ground, top);
  };
  return {
    time: hourly.time,
    snowCm: series('snowfall', SNOW_MODEL),
    rainMm: series('rain', SNOW_MODEL),
    precipMm: series('precipitation', SNOW_MODEL),
    // Là où ICON s'arrête, mieux vaut l'autre modèle que pas de soleil.
    sunshineS: hourly.time.map(
      (_, index) =>
        sunshineAt(SUN_MODEL, index) ?? sunshineAt(SNOW_MODEL, index),
    ),
  };
};

export const buildMapUrl = (points: { lat: number; lon: number }[]): string => {
  const params = new URLSearchParams({
    latitude: points.map((point) => point.lat).join(','),
    longitude: points.map((point) => point.lon).join(','),
    hourly: MAP_HOURLY.join(','),
    models: MAP_MODELS.join(','),
    past_days: String(PAST_DAYS),
    forecast_days: String(FORECAST_DAYS),
    timezone: 'Europe/Paris',
  });
  return `${ENDPOINT}?${params.toString()}`;
};

/**
 * Prévisions sur la grille de la carte : chutes de neige et ciel, par jour et
 * sur les heures de ski.
 * Un seul modèle par grandeur : la carte donne une vue d'ensemble, pas une
 * note.
 */
export const fetchOpenMeteoMap = async (
  _stations: unknown,
  fetchImpl: typeof fetch = fetch,
  _now?: Date,
  pause: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<GridWeather> => {
  const points = gridPoints(MAP_GRID);
  const elevM: number[] = [];
  const cells: HourlyCell[] = [];
  for (let start = 0; start < points.length; start += MAX_POINTS_PER_REQUEST) {
    const chunk = points.slice(start, start + MAX_POINTS_PER_REQUEST);
    const sent = start / MAX_POINTS_PER_REQUEST;
    // Dès le premier lot : la lecture des stations vient d'entamer la minute.
    if (sent % CHUNKS_WITHOUT_PAUSE === 0) {
      await pause(PAUSE_MS * CHUNKS_WITHOUT_PAUSE);
    }
    const response = await fetchImpl(buildMapUrl(chunk));
    if (!response.ok) {
      throw new Error(
        `Open-Meteo (carte) a répondu ${response.status} : ${await response.text()}`,
      );
    }
    const body = (await response.json()) as MapLocation | MapLocation[];
    const list = Array.isArray(body) ? body : [body];
    if (list.length !== chunk.length) {
      throw new Error(
        `Open-Meteo (carte) a renvoyé ${list.length} points pour ${chunk.length} demandés`,
      );
    }
    for (const location of list) {
      elevM.push(location.elevation);
      cells.push(toHourlyCell(location));
    }
  }
  const dates = [
    ...new Set((cells[0]?.time ?? []).map((time) => time.slice(0, 10))),
  ];
  return {
    elevM,
    days: dates.map((date) => ({
      date,
      snowfallCm: gridWindow(cells, date, [0, 24])?.snowCm ?? [],
      windows: MAP_WINDOWS.flatMap((window) => {
        const result = gridWindow(cells, date, window);
        return result ? [result] : [];
      }),
    })),
  };
};

import {
  cloudLayerAt,
  combinePrecip,
  combineTemperature,
  otherModelsWeight,
  stationBands,
  sunshineFromRadiation,
  type BandId,
  type CloudLevel,
  type HourlyInput,
  type ModelRun,
  type Station,
  type StationBandWeather,
} from '@ou-skier/shared';

const ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
const HOURLY_VARIABLES = [
  'temperature_2m',
  'wet_bulb_temperature_2m',
  'precipitation',
  'freezing_level_height',
  'cloud_cover',
  'cloud_cover_low',
  'wind_speed_10m',
  'wind_gusts_10m',
  'shortwave_radiation',
  'terrestrial_radiation',
] as const;
/**
 * Modèles moyennés heure par heure. Aucun n'est fiable seul en montagne :
 * Météo-France (AROME/ARPEGE) est le plus fin mais s'arrête à 4 jours, ICON
 * à 7 jours, le modèle européen va jusqu'à 15 jours.
 */
export const MODELS = [
  'meteofrance_seamless',
  'icon_seamless',
  'ecmwf_ifs025',
] as const;
type Model = (typeof MODELS)[number];
/**
 * Modèles retenus pour le rayonnement et le soleil. Météo-France en est exclu :
 * comparé aux relevés des postes, son rayonnement est trop fort de près de
 * 30 %, deux fois plus que celui des deux autres.
 */
const SUN_MODELS: readonly Model[] = ['icon_seamless', 'ecmwf_ifs025'];
/** Modèle de référence pour la température (voir `temperature.ts`). */
const ICON: Model = 'icon_seamless';
const OTHER_MODELS = MODELS.filter((model) => model !== ICON);
/** Jours passés récupérés pour initialiser l'état de la neige. */
const PAST_DAYS = 10;
const FORECAST_DAYS = 16;
const MAX_POINTS_PER_REQUEST = 20;

/**
 * Profil vertical des nuages : nébulosité par niveau de pression, pour savoir
 * si l'on skie dans la couche, au-dessus ou en dessous. Seul le modèle
 * Météo-France est assez fin pour cela, et seulement à 4 jours.
 */
const PROFILE_MODEL = 'meteofrance_seamless';
const PROFILE_LEVELS = [925, 900, 850, 800, 750, 700, 650, 600] as const;
const PROFILE_DAYS = 4;

type Variable = (typeof HOURLY_VARIABLES)[number];

interface OpenMeteoLocation {
  hourly: { time: string[] } & Record<string, (number | null)[]>;
}

interface Point {
  stationId: string;
  band: BandId;
  altM: number;
  lat: number;
  lon: number;
}

export const stationPoints = (stations: Station[]): Point[] =>
  stations.flatMap((station) =>
    Object.entries(stationBands(station)).map(([band, altM]) => ({
      stationId: station.id,
      band: band as BandId,
      altM,
      lat: station.coords.lat,
      lon: station.coords.lon,
    })),
  );

export const buildUrl = (points: Point[]): string => {
  const params = new URLSearchParams({
    latitude: points.map((point) => point.lat).join(','),
    longitude: points.map((point) => point.lon).join(','),
    // L'altitude demandée sert à corriger la température de la maille du modèle.
    elevation: points.map((point) => point.altM).join(','),
    hourly: HOURLY_VARIABLES.join(','),
    models: MODELS.join(','),
    past_days: String(PAST_DAYS),
    forecast_days: String(FORECAST_DAYS),
    timezone: 'Europe/Paris',
    wind_speed_unit: 'kmh',
  });
  return `${ENDPOINT}?${params.toString()}`;
};

const round = (value: number, digits: number): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export const toHourlyInputs = (
  location: OpenMeteoLocation,
  altM: number,
): HourlyInput[] => {
  const { hourly } = location;
  const valueOf = (
    variable: Variable,
    model: Model,
    index: number,
  ): number | null => hourly[`${variable}_${model}`]?.[index] ?? null;
  /** Valeur de chaque modèle pour une variable à une heure donnée. */
  const members = (
    variable: Variable,
    index: number,
    models: readonly Model[] = MODELS,
  ): (number | null)[] =>
    models.map((model) => valueOf(variable, model, index));
  /** Secondes de soleil dans l'heure selon chaque modèle. */
  const sunMembers = (
    index: number,
    models: readonly Model[] = SUN_MODELS,
  ): (number | null)[] =>
    models.map((model) => {
      const ground = valueOf('shortwave_radiation', model, index);
      const top = valueOf('terrestrial_radiation', model, index);
      return ground === null || top === null
        ? null
        : sunshineFromRadiation(ground, top);
    });
  const meanOf = (list: (number | null)[]): number | null => {
    const values = list.filter((value): value is number => value !== null);
    if (values.length === 0) return null;
    return values.reduce((total, value) => total + value, 0) / values.length;
  };
  const mean = (variable: Variable, index: number): number | null =>
    meanOf(members(variable, index));

  const combined = (
    variable: 'temperature_2m' | 'wet_bulb_temperature_2m',
    index: number,
  ): number | null =>
    combineTemperature(
      valueOf(variable, ICON, index),
      members(variable, index, OTHER_MODELS),
      altM,
    );
  /**
   * Après la fin d'ICON (sept jours), il ne reste que le modèle européen, trop
   * froid en altitude : sans raccord, la tendance se refroidirait d'un coup de
   * près de 3 °C. On garde l'écart moyen constaté tant que les deux existent.
   */
  const handoverC = ((): number => {
    const gaps = hourly.time.flatMap((_, index): number[] => {
      const european = valueOf('temperature_2m', 'ecmwf_ifs025', index);
      const tempC = combined('temperature_2m', index);
      return european === null ||
        tempC === null ||
        valueOf('temperature_2m', ICON, index) === null
        ? []
        : [tempC - european];
    });
    return (meanOf(gaps) ?? 0) * (1 - otherModelsWeight(altM));
  })();
  const tempAt = (index: number): number | null => {
    const tempC = combined('temperature_2m', index);
    const alone = MODELS.every(
      (model) =>
        (valueOf('temperature_2m', model, index) !== null) ===
        (model === 'ecmwf_ifs025'),
    );
    return tempC !== null && alone ? tempC + handoverC : tempC;
  };

  return hourly.time.flatMap((time, index): HourlyInput[] => {
    const tempC = tempAt(index);
    // Au-delà de l'horizon de tous les modèles, on s'arrête là.
    if (tempC === null) return [];
    const windKmh = mean('wind_speed_10m', index) ?? 0;
    const freezing = mean('freezing_level_height', index);
    const precipMm = members('precipitation', index);
    const sunshineS = sunMembers(index);
    // Sans ICON ni modèle européen, mieux vaut Météo-France que pas de soleil.
    const meanSunshineS =
      meanOf(sunshineS) ?? meanOf(sunMembers(index, MODELS));
    const swRadWm2 =
      meanOf(members('shortwave_radiation', index, SUN_MODELS)) ??
      mean('shortwave_radiation', index);
    return [
      {
        time,
        tempC: round(tempC, 1),
        // Sans raccord : elle départage pluie et neige, et le modèle européen
        // seul y réussit mieux que corrigé.
        wetBulbC: round(
          Math.min(tempC, combined('wet_bulb_temperature_2m', index) ?? tempC),
          1,
        ),
        precipMm: round(combinePrecip(precipMm) ?? 0, 2),
        windKmh: round(windKmh, 0),
        gustKmh: round(mean('wind_gusts_10m', index) ?? windKmh * 1.6, 0),
        cloudPct: round(mean('cloud_cover', index) ?? 0, 0),
        cloudLowPct: round(mean('cloud_cover_low', index) ?? 0, 0),
        sunshineS: round(meanSunshineS ?? 0, 0),
        swRadWm2: round(swRadWm2 ?? 0, 0),
        freezingLevelM: freezing === null ? null : round(freezing, 0),
        members: {
          sunshineS,
          precipMm,
        },
      },
    ];
  });
};

export const buildProfileUrl = (stations: Station[]): string => {
  const params = new URLSearchParams({
    latitude: stations.map((station) => station.coords.lat).join(','),
    longitude: stations.map((station) => station.coords.lon).join(','),
    hourly: PROFILE_LEVELS.flatMap((level) => [
      `cloud_cover_${level}hPa`,
      `geopotential_height_${level}hPa`,
    ]).join(','),
    models: PROFILE_MODEL,
    forecast_days: String(PROFILE_DAYS),
    timezone: 'Europe/Paris',
  });
  return `${ENDPOINT}?${params.toString()}`;
};

/** Profil de nébulosité heure par heure : `time` → niveaux. */
export const toCloudProfiles = (
  location: OpenMeteoLocation,
): Map<string, CloudLevel[]> => {
  const { hourly } = location;
  const profiles = new Map<string, CloudLevel[]>();
  hourly.time.forEach((time, index) => {
    const levels = PROFILE_LEVELS.flatMap((level): CloudLevel[] => {
      const coverPct = hourly[`cloud_cover_${level}hPa`]?.[index];
      const heightM = hourly[`geopotential_height_${level}hPa`]?.[index];
      return coverPct === null ||
        coverPct === undefined ||
        heightM === null ||
        heightM === undefined
        ? []
        : [{ heightM, coverPct }];
    });
    if (levels.length >= 2) profiles.set(time, levels);
  });
  return profiles;
};

const fetchLocations = async (
  url: string,
  expected: number,
  fetchImpl: typeof fetch,
): Promise<OpenMeteoLocation[]> => {
  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(
      `Open-Meteo a répondu ${response.status} : ${await response.text()}`,
    );
  }
  const body = (await response.json()) as
    OpenMeteoLocation | OpenMeteoLocation[];
  const locations = Array.isArray(body) ? body : [body];
  if (locations.length !== expected) {
    throw new Error(
      `Open-Meteo a renvoyé ${locations.length} points pour ${expected} demandés`,
    );
  }
  return locations;
};

/**
 * Récupère la météo horaire de toutes les tranches d'altitude des stations,
 * puis situe chaque tranche par rapport aux nuages à courte échéance.
 */
/**
 * Modèle dont on donne l'heure de calcul, pour chacun des trois moyennés :
 * celui qui sert aux deux premiers jours (la prévision de l'heure en cours).
 * Au-delà, les modèles « seamless » passent à des modèles plus grossiers.
 */
const RUN_MODELS: { label: string; model: string }[] = [
  { label: 'Météo-France', model: 'meteofrance_arome_france_hd' },
  { label: 'ICON', model: 'dwd_icon_d2' },
  { label: 'ECMWF', model: 'ecmwf_ifs025' },
];

/** Heure de calcul d'un modèle, d'après ses métadonnées Open-Meteo. */
export const toModelRun = (
  label: string,
  meta: { last_run_initialisation_time?: number },
): ModelRun | undefined =>
  typeof meta.last_run_initialisation_time === 'number'
    ? {
        label,
        runAt: new Date(meta.last_run_initialisation_time * 1000).toISOString(),
      }
    : undefined;

/**
 * Heure du dernier calcul de chaque modèle, au moment de la lecture. Un plus :
 * une métadonnée manquante ne doit pas bloquer la météo.
 */
const fetchModelRuns = async (fetchImpl: typeof fetch): Promise<ModelRun[]> => {
  const runs: ModelRun[] = [];
  for (const { label, model } of RUN_MODELS) {
    try {
      const response = await fetchImpl(
        `https://api.open-meteo.com/data/${model}/static/meta.json`,
      );
      if (!response.ok) continue;
      const run = toModelRun(
        label,
        (await response.json()) as { last_run_initialisation_time?: number },
      );
      if (run) runs.push(run);
    } catch (error) {
      console.warn(`Heure de calcul de ${model} indisponible :`, error);
    }
  }
  return runs;
};

/** Lecture Open-Meteo : météo par tranche d'altitude, et calculs utilisés. */
export interface OpenMeteoData {
  bands: StationBandWeather[];
  runs: ModelRun[];
}

/** Lectures enregistrées avant l'ajout des heures de calcul : un tableau seul. */
export const readOpenMeteoData = (
  data: OpenMeteoData | StationBandWeather[],
): OpenMeteoData => (Array.isArray(data) ? { bands: data, runs: [] } : data);

export const fetchOpenMeteo = async (
  stations: Station[],
  fetchImpl: typeof fetch = fetch,
): Promise<OpenMeteoData> => {
  // Lue avant la météo : un calcul paru entre les deux serait daté trop tôt,
  // jamais trop tard.
  const runs = await fetchModelRuns(fetchImpl);
  const points = stationPoints(stations);
  const weather: StationBandWeather[] = [];
  for (let start = 0; start < points.length; start += MAX_POINTS_PER_REQUEST) {
    const chunk = points.slice(start, start + MAX_POINTS_PER_REQUEST);
    const locations = await fetchLocations(
      buildUrl(chunk),
      chunk.length,
      fetchImpl,
    );
    chunk.forEach((point, index) => {
      weather.push({
        stationId: point.stationId,
        band: point.band,
        altM: point.altM,
        hours: toHourlyInputs(
          locations[index] as OpenMeteoLocation,
          point.altM,
        ),
      });
    });
  }

  // Le profil des nuages est un plus : son échec ne doit pas bloquer la météo.
  try {
    for (
      let start = 0;
      start < stations.length;
      start += MAX_POINTS_PER_REQUEST
    ) {
      const chunk = stations.slice(start, start + MAX_POINTS_PER_REQUEST);
      const locations = await fetchLocations(
        buildProfileUrl(chunk),
        chunk.length,
        fetchImpl,
      );
      chunk.forEach((station, index) => {
        const profiles = toCloudProfiles(locations[index] as OpenMeteoLocation);
        for (const entry of weather) {
          if (entry.stationId !== station.id) continue;
          for (const hour of entry.hours) {
            const levels = profiles.get(hour.time);
            const layer = levels && cloudLayerAt(levels, entry.altM);
            if (layer) hour.cloudLayer = layer;
          }
        }
      });
    }
  } catch (error) {
    console.warn('Profil des nuages indisponible :', error);
  }
  return { bands: weather, runs };
};

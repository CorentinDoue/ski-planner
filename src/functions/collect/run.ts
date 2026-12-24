import {
  MAP_GRID,
  buildOutputs,
  buildSnowMap,
  mergeObservations,
  enabledStations,
  parisDate,
  parisParts,
  type GridWeather,
  type MassifBulletin,
  type SnowPoint,
  type Station,
  type StationBandWeather,
  type StationObservation,
  type VerificationSummary,
} from '@ou-skier/shared';
import type { MeteoFranceObs } from './sources/meteoFranceObs';
import { readSkiradar, type SkiradarData } from './sources/skiradar';
import { isDue } from './schedule';
import { SOURCES, type Source } from './sources/registry';
import { KEYS, type Storage } from './storage';
import { readOpenMeteoData, type OpenMeteoData } from './sources/openMeteo';
import { recentVerification, verifyForecasts } from './verify';

interface SourceState {
  lastSuccessAt?: string;
  lastAttemptAt?: string;
  lastError?: string;
}
type State = Record<string, SourceState>;

interface Stored<T> {
  fetchedAt: string;
  /** Stations couvertes par cette lecture */
  stationIds: string[];
  data: T;
}

export interface CollectResult {
  refreshed: string[];
  /** Sources laissées de côté faute de clé d'accès */
  unconfigured: string[];
  skipped: string[];
  failed: Record<string, string>;
  published: boolean;
  /** Erreurs des prévisions sur les trente derniers jours */
  verification?: VerificationSummary[];
}

const sameStations = (stored: string[], stations: Station[]): boolean =>
  stored.length === stations.length &&
  stations.every((station) => stored.includes(station.id));

/**
 * Lit les sources arrivées à échéance, puis recalcule et publie les
 * prévisions si quelque chose a changé. Ne fait rien (et ne coûte rien)
 * quand aucune source n'est à rafraîchir.
 */
export const runCollect = async (args: {
  storage: Storage;
  now?: Date;
  fetchImpl?: typeof fetch;
  /** Attente entre requêtes espacées (remplacée dans les tests) */
  pause?: (ms: number) => Promise<void>;
  /**
   * Ignore les créneaux : `true` relit toutes les sources, une liste
   * d'identifiants ne relit que celles-là.
   */
  force?: boolean | readonly string[];
  /**
   * Recalcule et republie à partir des dernières lectures, même si aucune
   * source n'a été relue (après un changement de modèle ou de calcul).
   */
  republish?: boolean;
  stations?: Station[];
}): Promise<CollectResult> => {
  const { storage, fetchImpl, force = false, republish = false } = args;
  const now = args.now ?? new Date();
  const stations = args.stations ?? enabledStations();
  const state = JSON.parse((await storage.get(KEYS.state)) ?? '{}') as State;
  const result: CollectResult = {
    refreshed: [],
    unconfigured: [],
    skipped: [],
    failed: {},
    published: false,
  };

  /** Lit une source si elle est à échéance, sinon renvoie sa dernière lecture. */
  const refresh = async <T>(
    source: Source<T>,
  ): Promise<Stored<T> | undefined> => {
    if (source.isConfigured && !source.isConfigured()) {
      result.unconfigured.push(source.id);
      return undefined;
    }
    const sourceState = (state[source.id] ??= {});
    const latestRaw = await storage.get(KEYS.latest(source.id));
    const latest = latestRaw ? (JSON.parse(latestRaw) as Stored<T>) : undefined;
    // Une station ajoutée au catalogue doit être lue sans attendre le prochain créneau.
    const catalogChanged =
      !latest ||
      (!source.independentOfStations &&
        !sameStations(latest.stationIds, stations));
    const forced =
      force === true || (Array.isArray(force) && force.includes(source.id));
    const due =
      forced ||
      catalogChanged ||
      isDue(source.refreshAtHours, now, sourceState.lastSuccessAt);
    if (!due) {
      result.skipped.push(source.id);
      return latest;
    }

    sourceState.lastAttemptAt = now.toISOString();
    try {
      const fresh: Stored<T> = {
        fetchedAt: now.toISOString(),
        stationIds: stations.map((station) => station.id),
        data: await source.fetch(stations, fetchImpl, now, args.pause),
      };
      const body = JSON.stringify(fresh);
      const { date, hour } = parisParts(now);
      await storage.put(KEYS.raw(source.id, date, hour), body);
      await storage.put(KEYS.latest(source.id), body);
      sourceState.lastSuccessAt = now.toISOString();
      delete sourceState.lastError;
      result.refreshed.push(source.id);
      return fresh;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      sourceState.lastError = message;
      result.failed[source.id] = message;
      // On garde la dernière lecture réussie plutôt que de ne rien publier.
      return latest;
    }
  };

  const weatherRead = await refresh<OpenMeteoData | StationBandWeather[]>(
    SOURCES.openMeteo,
  );
  const weather = weatherRead && {
    ...weatherRead,
    data: readOpenMeteoData(weatherRead.data),
  };
  const observations = await refresh<Record<string, StationObservation>>(
    SOURCES.skipass,
  );
  const radarRead = await refresh<
    SkiradarData | Record<string, StationObservation>
  >(SOURCES.skiradar);
  const radar = readSkiradar(radarRead?.data);
  // Bulletin de chaque station : SkiRadar d'abord (pistes ouvertes, hauteurs
  // datées), complété par Skipass (risque d'avalanche, pistes de fond).
  const bulletins: Record<string, StationObservation> = {};
  for (const station of stations) {
    const merged = mergeObservations(
      radar.observations[station.id],
      observations?.data[station.id],
    );
    if (merged) bulletins[station.id] = merged;
  }
  const bulletinsFetchedAt = observations?.fetchedAt ?? radarRead?.fetchedAt;
  const posts = await refresh<MeteoFranceObs>(SOURCES.meteoFranceObs);
  const grid = await refresh<GridWeather>(SOURCES.openMeteoMap);
  // Le bulletin de l'après-midi couvre le lendemain : on garde le risque du
  // précédent, qui vaut encore pour la journée en cours.
  const earlierRaw = await storage.get(KEYS.latest(SOURCES.bera.id));
  const earlier = earlierRaw
    ? (JSON.parse(earlierRaw) as Stored<Record<string, MassifBulletin>>)
    : undefined;
  const massifs = await refresh<Record<string, MassifBulletin>>(SOURCES.bera);
  if (massifs && earlier && massifs !== earlier) {
    for (const [id, bulletin] of Object.entries(massifs.data)) {
      const before = earlier.data[id];
      if (!before) continue;
      const previous =
        before.validDate < bulletin.validDate
          ? { date: before.validDate, risk: before.risk }
          : before.previous;
      if (previous) bulletin.previous = previous;
    }
    await storage.put(KEYS.latest(SOURCES.bera.id), JSON.stringify(massifs));
  }
  const publicCache = { cacheControl: 'public, max-age=300' };

  // Hauteurs de neige mesurées : postes météo, et bulletins des stations.
  const snowPoints: SnowPoint[] = [...(posts?.data.snowPoints ?? [])];
  for (const station of stations) {
    const bulletin = bulletins[station.id];
    if (!bulletin) continue;
    const add = (depthCm?: number, altM?: number, where = ''): void => {
      if (depthCm === undefined || altM === undefined) return;
      snowPoints.push({
        name: `${station.name} (${where})`,
        ...station.coords,
        altM,
        depthCm,
        time: `${bulletin.date}T08:00`,
        kind: 'station',
      });
    };
    add(bulletin.depthTopCm, bulletin.altTopM, 'haut');
    add(bulletin.depthBottomCm, bulletin.altBottomM, 'bas');
  }

  // La météo est indispensable ; bulletin et relevés réels l'affinent.
  const publish = republish || result.refreshed.length > 0;
  if (weather && publish) {
    const { forecast, details } = buildOutputs({
      stations,
      weather: weather.data.bands,
      weatherFetchedAt: weather.fetchedAt,
      weatherRuns: weather.data.runs,
      observations: bulletins,
      observationsFetchedAt: bulletinsFetchedAt,
      posts: posts?.data.byStation,
      postsFetchedAt: posts?.fetchedAt,
      snowPoints,
      massifs: massifs?.data,
      massifsFetchedAt: massifs?.fetchedAt,
      facts: radar.facts,
      now,
    });
    await storage.put(KEYS.forecast, JSON.stringify(forecast), publicCache);
    for (const detail of details) {
      await storage.put(
        KEYS.station(detail.stationId),
        JSON.stringify(detail),
        publicCache,
      );
    }
    result.published = true;
  }

  // La carte est un plus : elle se passe de la météo des stations.
  if (grid && publish) {
    const map = buildSnowMap({
      grid: MAP_GRID,
      weather: grid.data,
      points: snowPoints,
      today: parisDate(now),
      now,
    });
    await storage.put(KEYS.map, JSON.stringify(map), publicCache);
  }

  // La vérification est un plus : son échec ne doit rien bloquer. De nouveaux
  // relevés n'arrivent qu'une fois par jour.
  try {
    if (posts && result.refreshed.includes(SOURCES.meteoFranceObs.id)) {
      await verifyForecasts({ storage, now, posts: posts.data.byStation });
    }
    const summary = await recentVerification(storage, now);
    if (summary.length > 0) result.verification = summary;
  } catch (error) {
    console.warn('Vérification des prévisions impossible :', error);
  }

  await storage.put(KEYS.state, JSON.stringify(state, null, 2));
  return result;
};

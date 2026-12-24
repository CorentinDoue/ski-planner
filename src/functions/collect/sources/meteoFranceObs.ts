import {
  addDays,
  parisDate,
  parisParts,
  type ObservedHour,
  type SnowPoint,
  type Station,
  type WeatherPostSeries,
} from '@ou-skier/shared';

/**
 * « Données climatologiques de base — horaires » de Météo-France, publiées sur
 * data.gouv.fr sous Licence Ouverte : un fichier CSV compressé par département,
 * couvrant l'année en cours et la précédente, régénéré chaque matin.
 */
const fileUrl = (dept: string, now: Date): string => {
  const year = Number(parisDate(now).slice(0, 4));
  return `https://meteofrance.s3.sbg.io.cloud.ovh.net/data/synchro_ftp/BASE/HOR/H_${dept}_latest-${year - 1}-${year}.csv.gz`;
};

/** Jours de relevés conservés : l'historique utile à l'état de la neige. */
const HISTORY_DAYS = 11;

/**
 * Départements lus pour la carte de la neige au sol, et critères des postes
 * retenus : en montagne, avec une hauteur de neige relevée depuis moins de
 * deux jours.
 */
const MAP_DEPTS = ['38', '73', '74', '05'];
const SNOW_POINT_MIN_ALT = 800;
const SNOW_POINT_MAX_AGE_DAYS = 2;

export interface MeteoFranceObs {
  /** Relevés horaires des postes associés à chaque station */
  byStation: Record<string, WeatherPostSeries[]>;
  /** Dernière hauteur de neige de chaque poste de montagne */
  snowPoints: SnowPoint[];
}

const toNumber = (value: string | undefined): number | undefined => {
  if (value === undefined || value.trim() === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

/** `AAAAMMJJHH` (UTC) → `YYYY-MM-DDTHH:00` à l'heure de Paris. */
export const toParisTime = (stamp: string): string => {
  const instant = new Date(
    `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}T${stamp.slice(8, 10)}:00:00Z`,
  );
  const { date, hour } = parisParts(instant);
  return `${date}T${String(hour).padStart(2, '0')}:00`;
};

/**
 * Lit un fichier horaire ligne à ligne (il fait plusieurs centaines de Mo une
 * fois décompressé). Garde les séries des postes demandés sur la période, et
 * la dernière hauteur de neige de chaque poste de montagne.
 */
export const readPosts = async (
  lines: AsyncIterable<string>,
  postIds: Set<string>,
  fromStamp: string,
  snowFromStamp: string = '9999999999',
): Promise<{
  posts: Map<string, WeatherPostSeries>;
  snowPoints: Map<string, SnowPoint>;
}> => {
  const posts = new Map<string, WeatherPostSeries>();
  const snowPoints = new Map<string, SnowPoint>();
  let columns: Record<string, number> | undefined;
  let stampColumn = 5;
  const earliest = fromStamp < snowFromStamp ? fromStamp : snowFromStamp;
  for await (const line of lines) {
    if (!columns) {
      columns = Object.fromEntries(
        line.split(';').map((name, index) => [name.trim(), index]),
      );
      stampColumn = columns.AAAAMMJJHH ?? stampColumn;
      continue;
    }
    // Le fichier couvre deux ans : on écarte les lignes anciennes sans les
    // découper entièrement (la date est dans les premières colonnes).
    let position = 0;
    for (let column = 0; column < stampColumn; column += 1) {
      position = line.indexOf(';', position) + 1;
    }
    const stamp = line.slice(position, position + 10);
    if (stamp < earliest) continue;
    const id = line.slice(0, line.indexOf(';'));
    const wanted = postIds.has(id) && stamp >= fromStamp;
    if (!wanted && stamp < snowFromStamp) continue;

    const cells = line.split(';');
    const cell = (name: string): string | undefined =>
      columns?.[name] === undefined ? undefined : cells[columns[name]];
    const altM = toNumber(cell('ALTI')) ?? 0;
    const name = (cell('NOM_USUEL') ?? id).trim();
    const lat = toNumber(cell('LAT'));
    const lon = toNumber(cell('LON'));
    const snowDepthCm = toNumber(cell('NEIGETOT'));
    const time = toParisTime(stamp);

    if (
      stamp >= snowFromStamp &&
      snowDepthCm !== undefined &&
      altM >= SNOW_POINT_MIN_ALT &&
      lat !== undefined &&
      lon !== undefined
    ) {
      const known = snowPoints.get(id);
      if (!known || time > known.time) {
        snowPoints.set(id, {
          name,
          lat,
          lon,
          altM,
          depthCm: snowDepthCm,
          time,
          kind: 'post',
        });
      }
    }
    if (!wanted) continue;

    let post = posts.get(id);
    if (!post) {
      post = { id, name, altM, hours: [] };
      if (lat !== undefined && lon !== undefined) {
        post.lat = lat;
        post.lon = lon;
      }
      posts.set(id, post);
    }
    const wind = toNumber(cell('FF'));
    const gust = toNumber(cell('FXI'));
    const hour: ObservedHour = { time };
    const tempC = toNumber(cell('T'));
    const humidityPct = toNumber(cell('U'));
    const precipMm = toNumber(cell('RR1'));
    const sunshineMin = toNumber(cell('INS'));
    if (tempC !== undefined) hour.tempC = tempC;
    if (humidityPct !== undefined) hour.humidityPct = humidityPct;
    if (precipMm !== undefined) hour.precipMm = precipMm;
    // Vent en m/s dans le fichier.
    if (wind !== undefined) hour.windKmh = Math.round(wind * 3.6);
    if (gust !== undefined) hour.gustKmh = Math.round(gust * 3.6);
    if (snowDepthCm !== undefined) hour.snowDepthCm = snowDepthCm;
    // Ensoleillement en minutes dans le fichier.
    if (sunshineMin !== undefined) hour.sunshineS = sunshineMin * 60;
    post.hours.push(hour);
  }
  for (const post of posts.values()) {
    post.hours.sort((a, b) => a.time.localeCompare(b.time));
  }
  return { posts, snowPoints };
};

/** Découpe un flux compressé en lignes de texte. */
async function* gunzipLines(
  body: ReadableStream<Uint8Array>,
): AsyncIterable<string> {
  const text = body
    .pipeThrough(new DecompressionStream('gzip'))
    .pipeThrough(new TextDecoderStream());
  let rest = '';
  for await (const chunk of text as unknown as AsyncIterable<string>) {
    const parts = (rest + chunk).split('\n');
    rest = parts.pop() ?? '';
    yield* parts;
  }
  if (rest) yield rest;
}

const stampOf = (date: string): string => `${date.replaceAll('-', '')}00`;

/**
 * Récupère les relevés horaires des postes météo associés aux stations, et
 * les hauteurs de neige des postes de montagne pour la carte.
 * Un département en échec n'empêche pas les autres ; l'ensemble n'échoue que
 * si rien n'a pu être lu.
 */
export const fetchMeteoFranceObs = async (
  stations: Station[],
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<MeteoFranceObs> => {
  const wanted = stations.flatMap((station) => station.weatherPosts ?? []);
  const today = parisDate(now);
  const fromStamp = stampOf(addDays(today, -HISTORY_DAYS));
  const snowFromStamp = stampOf(addDays(today, -SNOW_POINT_MAX_AGE_DAYS));
  const depts = [
    ...new Set([...wanted.map((post) => post.dept), ...MAP_DEPTS]),
  ];
  const posts = new Map<string, WeatherPostSeries>();
  const snowPoints = new Map<string, SnowPoint>();
  const errors: string[] = [];

  for (const dept of depts) {
    try {
      const response = await fetchImpl(fileUrl(dept, now));
      if (!response.ok || !response.body) {
        throw new Error(`réponse ${response.status}`);
      }
      const ids = new Set(
        wanted.filter((post) => post.dept === dept).map((post) => post.id),
      );
      const found = await readPosts(
        gunzipLines(response.body),
        ids,
        fromStamp,
        snowFromStamp,
      );
      for (const [id, post] of found.posts) posts.set(id, post);
      for (const [id, point] of found.snowPoints) snowPoints.set(id, point);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`département ${dept} : ${message}`);
    }
  }
  if (posts.size === 0 && snowPoints.size === 0) {
    throw new Error(
      `Relevés Météo-France : ${errors.join(' ; ') || 'aucun poste trouvé'}`,
    );
  }

  const byStation: Record<string, WeatherPostSeries[]> = {};
  for (const station of stations) {
    const series = (station.weatherPosts ?? []).flatMap((post) => {
      const found = posts.get(post.id);
      return found ? [found] : [];
    });
    if (series.length > 0) byStation[station.id] = series;
  }
  return { byStation, snowPoints: [...snowPoints.values()] };
};

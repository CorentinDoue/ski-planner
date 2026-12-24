import { SKY_KINDS, STATIONS_BY_ID } from '@ou-skier/shared';
import { describe, expect, it } from 'vitest';
import { runCollect } from './run';
import { gzipSync } from 'node:zlib';
import { readPosts, toParisTime } from './sources/meteoFranceObs';
import { MODELS } from './sources/openMeteo';
import { parseSkipassSnowReport } from './sources/skipass';
import { isDue, slotKey } from './schedule';
import { KEYS, type Storage } from './storage';

const SLOTS = [5, 11, 17, 21];
// En décembre, Paris est à UTC+1.
const paris = (date: string, hour: number, minute = 0): Date =>
  new Date(
    `${date}T${String(hour - 1).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`,
  );

describe('créneaux de rafraîchissement', () => {
  it('rattache un instant au dernier créneau passé', () => {
    expect(slotKey(SLOTS, paris('2026-12-19', 12))).toBe('2026-12-19T11');
    expect(slotKey(SLOTS, paris('2026-12-19', 3))).toBe('2026-12-18T21');
  });

  it('ne relit pas une source déjà lue dans le créneau en cours', () => {
    const last = paris('2026-12-19', 11, 10).toISOString();
    expect(isDue(SLOTS, paris('2026-12-19', 12, 10), last)).toBe(false);
    expect(isDue(SLOTS, paris('2026-12-19', 16, 10), last)).toBe(false);
    expect(isDue(SLOTS, paris('2026-12-19', 17, 10), last)).toBe(true);
  });

  it('lit une source jamais lue, et une source quotidienne une fois par jour', () => {
    expect(isDue([17], paris('2026-12-19', 9), undefined)).toBe(true);
    const last = paris('2026-12-19', 17, 10).toISOString();
    expect(isDue([17], paris('2026-12-20', 16, 10), last)).toBe(false);
    expect(isDue([17], paris('2026-12-20', 17, 10), last)).toBe(true);
  });
});

const memoryStorage = (): Storage & { files: Map<string, string> } => {
  const files = new Map<string, string>();
  return {
    files,
    get: async (key) => files.get(key),
    put: async (key, body) => {
      files.set(key, body);
    },
  };
};

const SKIPASS_PAGE = `
<p>La hauteur de neige en haut des pistes &agrave; Chamrousse est de 85 cm.
60% &agrave; 70% du domaine skiable est ouvert. Faites attention, le risque
d&#039;avalanches est marqu&eacute; &agrave; fort (niveau 3 &agrave; 4 sur 5)</p>
<div class="snow-height-value"> 85<span class="unit"> cm</span> </div>
<div class="altitude altitude-top">à 2250m</div>
<div class="snow-height-value"> 35<span class="unit"> cm</span> </div>
<div class="altitude">à 1420m</div>
<h4>Neige</h4> <span>Dure</span> dernière chute le 19 décembre 2026 (5cm)
<h3>Pistes</h3> <strong>Nordique</strong> <ul>
<li class="snow-report-slopes"> Arselle <span class="ouv">ouverte</span></li>
<li class="snow-report-slopes"> Lac Achard <span class="fer">fermée</span></li>
</ul>`;

const OBS_CSV = [
  'NUM_POSTE;NOM_USUEL;LAT;LON;ALTI;AAAAMMJJHH;RR1;FF;FXI;T;U;NEIGETOT',
  '38567002;CHAMROUSSE;45.128;5.878;1730;2026120100;0.0;1.0;2.0;-9.0;80;20',
  '38567002;CHAMROUSSE;45.128;5.878;1730;2026121904;1.2;9.7;16.8;0.7;76;29',
  '38999999;AILLEURS;45.0;5.0;300;2026121904;0.0;1.0;2.0;5.0;80;',
  '38005402;AIGLETON-NIVOSE;45.231;6.038;2240;2026121904;;2.9;6.8;-4.5;93;117',
].join('\n');

const fakeFetch = (calls: {
  meteo: number;
  skipass: number;
  map?: number;
}): typeof fetch =>
  (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    if (url.hostname.includes('skipass')) {
      calls.skipass += 1;
      return new Response(SKIPASS_PAGE);
    }
    if (url.hostname.includes('skiradar')) {
      return new Response(JSON.stringify({ totalPages: 1, stations: [] }));
    }
    if (url.hostname.includes('meteofrance')) {
      return new Response(gzipSync(OBS_CSV));
    }
    // Métadonnées des modèles : ICON n'en publie pas ici, la collecte s'en passe.
    if (url.pathname.endsWith('/static/meta.json')) {
      return url.pathname.includes('icon')
        ? new Response('absent', { status: 404 })
        : new Response(
            JSON.stringify({
              last_run_initialisation_time:
                Date.parse('2026-12-19T06:00:00Z') / 1000,
            }),
          );
    }
    // Profil des nuages : absent du modèle factice, la collecte doit s'en passer.
    if (url.searchParams.get('hourly')?.includes('hPa')) {
      return new Response('indisponible', { status: 400 });
    }
    const points = url.searchParams.get('latitude')!.split(',').length;
    // Grille de la carte : quatre jours, neige à minuit. Le meilleur modèle
    // voit un grand ciel bleu, ICON un ciel bouché.
    if (url.searchParams.get('models')?.includes('best_match')) {
      calls.map = (calls.map ?? 0) + 1;
      const snowByDay = [0, 10, 5, 20];
      const time = snowByDay.flatMap((_, day) =>
        Array.from(
          { length: 24 },
          (_hour, hour) =>
            `2026-12-${17 + day}T${String(hour).padStart(2, '0')}:00`,
        ),
      );
      const flat = (value: number): number[] => time.map(() => value);
      const hourly = {
        time,
        snowfall_best_match: time.map((_, index) =>
          index % 24 === 0 ? snowByDay[index / 24] : 0,
        ),
        rain_best_match: flat(0),
        precipitation_best_match: flat(0),
        shortwave_radiation_best_match: flat(360),
        terrestrial_radiation_best_match: flat(500),
        shortwave_radiation_icon_seamless: flat(100),
        terrestrial_radiation_icon_seamless: flat(500),
      };
      return new Response(
        JSON.stringify(Array(points).fill({ elevation: 1500, hourly })),
      );
    }
    calls.meteo += 1;
    const time = Array.from({ length: 5 * 24 }, (_, index) => {
      const day = String(17 + Math.floor(index / 24)).padStart(2, '0');
      return `2026-12-${day}T${String(index % 24).padStart(2, '0')}:00`;
    });
    const values: Record<string, number> = {
      temperature_2m: -4,
      wet_bulb_temperature_2m: -5,
      precipitation: 0,
      freezing_level_height: 1200,
      cloud_cover: 10,
      cloud_cover_low: 0,
      wind_speed_10m: 10,
      wind_gusts_10m: 20,
      shortwave_radiation: 200,
      terrestrial_radiation: 280,
    };
    const hourly: Record<string, unknown> = { time };
    for (const model of MODELS) {
      for (const [variable, value] of Object.entries(values)) {
        hourly[`${variable}_${model}`] = time.map(() => value);
      }
    }
    const body = points === 1 ? { hourly } : Array(points).fill({ hourly });
    return new Response(JSON.stringify(body));
  }) as typeof fetch;

describe('parseSkipassSnowReport', () => {
  it('lit hauteurs, ouverture, risque et pistes de fond', () => {
    const report = parseSkipassSnowReport(
      SKIPASS_PAGE,
      paris('2026-12-19', 11),
    );
    expect(report).toMatchObject({
      date: '2026-12-19',
      depthTopCm: 85,
      altTopM: 2250,
      depthBottomCm: 35,
      altBottomM: 1420,
      openPct: 65,
      avalancheRisk: { min: 3, max: 4 },
      nordicSlopes: { open: 1, total: 2 },
    });
  });

  it('laisse vides les champs absents de la page', () => {
    const report = parseSkipassSnowReport('<p>rien</p>', new Date());
    expect(report.depthTopCm).toBeUndefined();
    expect(report.openPct).toBeUndefined();
  });
});

describe('relevés Météo-France', () => {
  it('convertit l’heure UTC du fichier en heure de Paris', () => {
    expect(toParisTime('2026121904')).toBe('2026-12-19T05:00');
    expect(toParisTime('2026121823')).toBe('2026-12-19T00:00');
    expect(toParisTime('2026070110')).toBe('2026-07-01T12:00');
  });

  it('ne garde que les postes et la période demandés', async () => {
    async function* lines() {
      yield* OBS_CSV.split('\n');
    }
    const { posts, snowPoints } = await readPosts(
      lines(),
      new Set(['38567002', '38005402']),
      '2026120800',
      '2026121700',
    );
    // Hauteurs de neige : postes de montagne seulement, relevé récent.
    expect([...snowPoints.values()].map((point) => point.depthCm)).toEqual([
      29, 117,
    ]);
    expect([...posts.keys()]).toEqual(['38567002', '38005402']);
    expect(posts.get('38567002')).toMatchObject({
      name: 'CHAMROUSSE',
      altM: 1730,
      hours: [
        {
          time: '2026-12-19T05:00',
          tempC: 0.7,
          humidityPct: 76,
          precipMm: 1.2,
          windKmh: 35,
          gustKmh: 60,
          snowDepthCm: 29,
        },
      ],
    });
    // La Nivôse ne mesure pas les précipitations : le champ reste absent.
    expect(posts.get('38005402')!.hours[0]!.precipMm).toBeUndefined();
  });
});

describe('runCollect', () => {
  const stations = [STATIONS_BY_ID['chamrousse']!];

  it('lit chaque source à son rythme et ne refait rien entre deux créneaux', async () => {
    const storage = memoryStorage();
    const calls = { meteo: 0, skipass: 0 };
    const fetchImpl = fakeFetch(calls);

    const first = await runCollect({
      pause: async () => {},
      storage,
      stations,
      fetchImpl,
      now: paris('2026-12-19', 11, 10),
    });
    expect(first.refreshed).toEqual([
      'open-meteo',
      'skipass',
      'skiradar',
      'meteo-france-obs',
      'open-meteo-map',
    ]);
    // Fiche détaillée de la station et carte : des fichiers statiques de plus.
    const detail = JSON.parse(storage.files.get(KEYS.station('chamrousse'))!);
    expect(detail.history).toHaveLength(2);
    expect(detail.series.high.tempC.length).toBe(
      detail.series.high.depthCm.length,
    );
    expect(detail.posts[0].latest.snowDepthCm).toBe(29);
    // Heure de calcul de chaque modèle lu, sans celui qui manque.
    const published = JSON.parse(storage.files.get(KEYS.forecast)!);
    expect(published.sources['open-meteo'].runs).toEqual([
      { label: 'Météo-France', runAt: '2026-12-19T06:00:00.000Z' },
      { label: 'ECMWF', runAt: '2026-12-19T06:00:00.000Z' },
    ]);
    const map = JSON.parse(storage.files.get(KEYS.map)!);
    expect(map.days.map((day: { date: string }) => day.date)).toEqual([
      '2026-12-19',
      '2026-12-20',
    ]);
    // Cumul de trois jours : 17, 18 et 19 décembre.
    expect(map.days[0].freshCm[0]).toBe(15);
    // Le soleil vient d'ICON, pas du modèle qui donne la neige.
    expect(SKY_KINDS[map.days[0].sky[0]]).toBe('cloud');
    expect(map.points.map((point: { kind: string }) => point.kind)).toEqual([
      'post',
      'post',
      'station',
      'station',
    ]);
    expect(
      JSON.parse(storage.files.get(KEYS.forecast)!).stations[0].weatherPosts,
    ).toHaveLength(2);
    expect(first.published).toBe(true);
    const forecast = JSON.parse(storage.files.get(KEYS.forecast)!);
    expect(forecast.today).toBe('2026-12-19');
    expect(forecast.stations[0].observation.depthTopCm).toBe(85);
    const today = forecast.stations[0].days[0];
    expect(today.bands.high.depthCm).toBeGreaterThan(60);
    expect(today.practices.piste.score).toBeGreaterThan(75);

    const second = await runCollect({
      pause: async () => {},
      storage,
      stations,
      fetchImpl,
      now: paris('2026-12-19', 12, 10),
    });
    expect(second.skipped).toEqual([
      'open-meteo',
      'skipass',
      'skiradar',
      'meteo-france-obs',
      'open-meteo-map',
    ]);
    expect(second.published).toBe(false);

    // 17 h : la météo est relue, pas le bulletin, publié une fois par jour.
    const third = await runCollect({
      pause: async () => {},
      storage,
      stations,
      fetchImpl,
      now: paris('2026-12-19', 17, 10),
    });
    expect(third.refreshed).toEqual(['open-meteo', 'open-meteo-map']);
    expect(third.skipped).toEqual(['skipass', 'skiradar', 'meteo-france-obs']);
    // La grille de la carte tient en trente requêtes de cent points.
    expect(calls).toEqual({ meteo: 2, skipass: 1, map: 60 });
  });

  it('relit tout de suite quand une station est ajoutée', async () => {
    const storage = memoryStorage();
    const fetchImpl = fakeFetch({ meteo: 0, skipass: 0 });
    const now = paris('2026-12-19', 11, 10);
    await runCollect({
      pause: async () => {},
      storage,
      stations,
      fetchImpl,
      now,
    });
    const more = [...stations, STATIONS_BY_ID['bessans']!];
    const result = await runCollect({
      pause: async () => {},
      storage,
      stations: more,
      fetchImpl,
      now,
    });
    expect(result.refreshed).toContain('open-meteo');
    // La grille de la carte ne dépend pas du catalogue : elle attend son créneau.
    expect(result.skipped).toContain('open-meteo-map');
    expect(JSON.parse(storage.files.get(KEYS.forecast)!).stations).toHaveLength(
      2,
    );
  });

  it('ne relit que les sources forcées, puis republie sans rien relire', async () => {
    const storage = memoryStorage();
    const fetchImpl = fakeFetch({ meteo: 0, skipass: 0 });
    const now = paris('2026-12-19', 11, 10);
    const run = (options: { force?: string[]; republish?: boolean }) =>
      runCollect({
        pause: async () => {},
        storage,
        stations,
        fetchImpl,
        now,
        ...options,
      });
    await run({});
    const forced = await run({ force: ['skipass'] });
    expect(forced.refreshed).toEqual(['skipass']);
    expect(forced.published).toBe(true);

    storage.files.delete(KEYS.forecast);
    const idle = await run({});
    expect(idle.refreshed).toEqual([]);
    expect(storage.files.has(KEYS.forecast)).toBe(false);
    const republished = await run({ republish: true });
    expect(republished.refreshed).toEqual([]);
    expect(republished.published).toBe(true);
    expect(storage.files.has(KEYS.forecast)).toBe(true);
    expect(storage.files.has(KEYS.map)).toBe(true);
  });

  it('publie quand même si seul le bulletin échoue', async () => {
    const storage = memoryStorage();
    const meteo = fakeFetch({ meteo: 0, skipass: 0 });
    const fetchImpl = (async (input: string | URL | Request) =>
      String(input).includes('skipass')
        ? new Response('boom', { status: 503 })
        : meteo(input)) as typeof fetch;
    const result = await runCollect({
      pause: async () => {},
      storage,
      stations,
      fetchImpl,
      now: paris('2026-12-19', 11, 10),
    });
    expect(result.failed.skipass).toContain('503');
    expect(result.published).toBe(true);
    const forecast = JSON.parse(storage.files.get(KEYS.forecast)!);
    expect(forecast.stations[0].days[0].bands.high.depthCm).toBeNull();
  });

  it('ne publie rien quand la météo échoue', async () => {
    const storage = memoryStorage();
    const failing = (async () =>
      new Response('boom', { status: 500 })) as typeof fetch;
    const result = await runCollect({
      pause: async () => {},
      storage,
      stations,
      fetchImpl: failing,
      now: paris('2026-12-19', 11, 10),
    });
    expect(result.failed['open-meteo']).toContain('500');
    expect(result.published).toBe(false);
    expect(storage.files.has(KEYS.forecast)).toBe(false);
  });
});

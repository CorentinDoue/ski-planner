import {
  VERIFICATION,
  addDays,
  parisDate,
  summarizeVerification,
  verifyDay,
  type StationBandWeather,
  type VerificationRecord,
  type VerificationSummary,
  type WeatherPostSeries,
} from '@ou-skier/shared';
import { readOpenMeteoData, type OpenMeteoData } from './sources/openMeteo';
import { KEYS, type Storage } from './storage';

/** Jours écoulés repris s'ils manquent : un échec ne laisse pas de trou. */
const CATCH_UP_DAYS = 3;
/** La lecture de 5 h, ou celle qui l'a remplacée si elle a échoué. */
const READING_HOURS = [5, 6, 7, 8, 9, 10];
/** Période du résumé affiché après une collecte. */
const SUMMARY_DAYS = 30;

const readHistory = async (storage: Storage): Promise<VerificationRecord[]> =>
  JSON.parse(
    (await storage.get(KEYS.verification)) ?? '[]',
  ) as VerificationRecord[];

/** Prévision archivée du matin d'une date, si elle existe. */
const morningForecast = async (
  storage: Storage,
  date: string,
): Promise<StationBandWeather[] | undefined> => {
  for (const hour of READING_HOURS) {
    const body = await storage.get(KEYS.raw('open-meteo', date, hour));
    if (!body) continue;
    const { data } = JSON.parse(body) as {
      data: OpenMeteoData | StationBandWeather[];
    };
    return readOpenMeteoData(data).bands;
  }
  return undefined;
};

/**
 * Compare les derniers jours écoulés aux prévisions archivées, et complète
 * l'historique. Ne lit que le stockage : aucun appel aux sources.
 */
export const verifyForecasts = async (args: {
  storage: Storage;
  now: Date;
  posts: Record<string, WeatherPostSeries[]>;
}): Promise<void> => {
  const { storage, now, posts } = args;
  const today = parisDate(now);
  const history = await readHistory(storage);
  const done = new Set(history.map((item) => `${item.date}/${item.leadDays}`));
  // Par date de lecture : chaque archive, lourde, n'est ouverte qu'une fois.
  const wanted = new Map<string, { date: string; leadDays: number }[]>();
  for (let ago = CATCH_UP_DAYS; ago >= 1; ago -= 1) {
    const date = addDays(today, -ago);
    for (const leadDays of VERIFICATION.leadDays) {
      if (done.has(`${date}/${leadDays}`)) continue;
      const readOn = addDays(date, -leadDays);
      wanted.set(readOn, [...(wanted.get(readOn) ?? []), { date, leadDays }]);
    }
  }
  const added: VerificationRecord[] = [];
  for (const [readOn, days] of wanted) {
    const forecast = await morningForecast(storage, readOn);
    if (!forecast) continue;
    for (const day of days)
      added.push(...verifyDay({ ...day, forecast, posts }));
  }
  if (added.length === 0) return;
  const oldest = addDays(today, -VERIFICATION.historyDays);
  const kept = [...history, ...added]
    .filter((item) => item.date >= oldest)
    .sort((a, b) => a.date.localeCompare(b.date) || a.leadDays - b.leadDays);
  await storage.put(KEYS.verification, JSON.stringify(kept));
};

/** Erreurs moyennes des trente derniers jours, si l'historique existe. */
export const recentVerification = async (
  storage: Storage,
  now: Date,
): Promise<VerificationSummary[]> =>
  summarizeVerification(
    await readHistory(storage),
    addDays(parisDate(now), -SUMMARY_DAYS),
  );

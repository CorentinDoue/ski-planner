export interface PutOptions {
  contentType?: string;
  cacheControl?: string;
}

/** Stockage clé → texte, implémenté par S3 en production et par le disque en local. */
export interface Storage {
  get(key: string): Promise<string | undefined>;
  put(key: string, body: string, options?: PutOptions): Promise<void>;
}

/** Clés utilisées dans le stockage. Seul le préfixe `data/` est servi au public. */
export const KEYS = {
  forecast: 'data/forecast.json',
  map: 'data/map.json',
  station: (stationId: string): string => `data/stations/${stationId}.json`,
  state: 'state/sources.json',
  /** Écarts entre prévisions et relevés, jour par jour (non public) */
  verification: 'verification/history.json',
  latest: (sourceId: string): string => `latest/${sourceId}.json`,
  raw: (sourceId: string, date: string, hour: number): string =>
    `raw/${sourceId}/${date}/${String(hour).padStart(2, '0')}.json`,
};

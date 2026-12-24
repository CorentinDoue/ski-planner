import type { HourlyInput, WeatherPostSeries } from '../types';

/** Baisse de température avec l'altitude (°C par mètre). */
export const LAPSE_RATE = 0.0055;

/**
 * Température humide d'après la température et l'humidité relative
 * (formule de Stull, 2011), valable pour une humidité de 5 à 99 %.
 */
export const wetBulbFrom = (tempC: number, humidityPct: number): number => {
  const rh = Math.min(99, Math.max(5, humidityPct));
  return (
    tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) +
    Math.atan(tempC + rh) -
    Math.atan(rh - 1.676331) +
    0.00391838 * rh ** 1.5 * Math.atan(0.023101 * rh) -
    4.686035
  );
};

type Field = 'tempC' | 'precipMm' | 'windKmh';

/**
 * Remplace, pour les heures déjà écoulées, les valeurs du modèle par les
 * relevés réels des postes météo proches. Pour chaque grandeur on prend le
 * poste le plus proche en altitude qui la mesure ; la température est ramenée
 * à l'altitude de la tranche. Nébulosité et soleil ne sont pas mesurés : ils
 * restent ceux du modèle.
 */
export const applyObservedWeather = (
  hours: HourlyInput[],
  posts: WeatherPostSeries[],
  altM: number,
): HourlyInput[] => {
  if (posts.length === 0) return hours;
  const byAltitude = [...posts].sort(
    (a, b) => Math.abs(a.altM - altM) - Math.abs(b.altM - altM),
  );
  const indexed = byAltitude.map((post) => ({
    post,
    byTime: new Map(post.hours.map((hour) => [hour.time, hour])),
  }));
  const find = (time: string, field: Field) => {
    for (const { post, byTime } of indexed) {
      const hour = byTime.get(time);
      if (hour?.[field] !== undefined) return { post, hour };
    }
    return undefined;
  };

  return hours.map((hour) => {
    const temp = find(hour.time, 'tempC');
    const precip = find(hour.time, 'precipMm');
    const wind = find(hour.time, 'windKmh');
    if (!temp && !precip && !wind) return hour;

    const merged: HourlyInput = { ...hour, observed: true };
    if (temp) {
      const tempC =
        (temp.hour.tempC as number) - LAPSE_RATE * (altM - temp.post.altM);
      merged.tempC = Math.round(tempC * 10) / 10;
      merged.wetBulbC =
        temp.hour.humidityPct === undefined
          ? Math.round((hour.wetBulbC + tempC - hour.tempC) * 10) / 10
          : Math.round(wetBulbFrom(tempC, temp.hour.humidityPct) * 10) / 10;
    }
    if (precip) {
      merged.precipMm = precip.hour.precipMm as number;
      merged.precipObserved = true;
    }
    if (wind) {
      merged.windKmh = wind.hour.windKmh as number;
      merged.gustKmh = wind.hour.gustKmh ?? merged.windKmh * 1.6;
    }
    return merged;
  });
};

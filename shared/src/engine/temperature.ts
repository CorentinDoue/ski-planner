/**
 * Poids des modèles pour la température, selon l'altitude.
 *
 * Comparé aux relevés de 16 postes, ICON est le plus juste. En altitude, les
 * autres modèles sont nettement trop froids, surtout par nuit claire (jusqu'à
 * 3 °C au-dessus de 2 000 m) : ICON y prend peu à peu toute la place. C'est une
 * donnée d'entrée, la même pour les trois pratiques.
 */
export const TEMPERATURE = {
  /** Poids d'ICON, les autres modèles valant au plus 1. */
  iconWeight: 2,
  /** Jusqu'à cette altitude, les autres modèles comptent pleinement. */
  mixedBelowM: 1400,
  /** À partir de cette altitude, ICON est seul. */
  iconOnlyAboveM: 2200,
};

/** Poids des autres modèles : 1 en bas, 0 en altitude, progressif entre deux. */
export const otherModelsWeight = (altM: number): number => {
  const { mixedBelowM, iconOnlyAboveM } = TEMPERATURE;
  return Math.min(
    1,
    Math.max(0, (iconOnlyAboveM - altM) / (iconOnlyAboveM - mixedBelowM)),
  );
};

/**
 * Température retenue, ou `null` si aucun modèle ne va jusque-là. Sans ICON,
 * les autres modèles comptent à égalité, quelle que soit l'altitude.
 */
export const combineTemperature = (
  icon: number | null,
  others: (number | null)[],
  altM: number,
): number | null => {
  const known = others.filter((value): value is number => value !== null);
  const total = known.reduce((sum, value) => sum + value, 0);
  if (icon === null) return known.length === 0 ? null : total / known.length;
  const weight = otherModelsWeight(altM);
  return (
    (icon * TEMPERATURE.iconWeight + total * weight) /
    (TEMPERATURE.iconWeight + known.length * weight)
  );
};

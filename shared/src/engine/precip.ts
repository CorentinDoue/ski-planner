/**
 * Précipitations d'une heure, d'après plusieurs modèles.
 *
 * La moyenne seule étale la pluie : une averse vue par un seul modèle devient
 * une petite pluie annoncée partout. La médiane seule l'efface, mais rogne
 * aussi les grosses chutes. On garde donc la moyenne quand assez de modèles
 * voient tomber quelque chose, et la médiane sinon.
 *
 * C'est une donnée d'entrée, la même pour les trois pratiques : elle fait la
 * neige fraîche de la poudreuse, et la pluie qui mouille les pistes et les
 * traces de fond.
 */
export const PRECIP = {
  /** Précipitation (mm dans l'heure) à partir de laquelle un modèle « voit » quelque chose. */
  wetMmPerHour: 0.1,
  /** Nombre de modèles qui doivent le voir pour garder la moyenne. */
  minWetModels: 2,
};

const mean = (values: number[]): number =>
  values.reduce((total, value) => total + value, 0) / values.length;

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[middle] as number)
    : mean(sorted.slice(middle - 1, middle + 1));
};

/**
 * Précipitations retenues (mm), ou `null` si aucun modèle ne va jusque-là.
 * À un ou deux modèles, à longue échéance, c'est toujours leur moyenne.
 */
export const combinePrecip = (members: (number | null)[]): number | null => {
  const values = members.filter((value): value is number => value !== null);
  if (values.length === 0) return null;
  const wet = values.filter((value) => value >= PRECIP.wetMmPerHour).length;
  return wet >= PRECIP.minWetModels ? mean(values) : median(values);
};

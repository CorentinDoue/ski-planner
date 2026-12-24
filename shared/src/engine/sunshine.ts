import { curve, type Curve } from './curve';

/**
 * Durée de soleil d'une heure, déduite du rayonnement reçu au sol.
 *
 * La durée de soleil calculée par Open-Meteo est beaucoup trop généreuse en
 * montagne : 70 à 85 % de soleil annoncés pour 40 à 50 % mesurés. On part donc
 * de l'indice de clarté : la part du rayonnement disponible au-dessus de
 * l'atmosphère qui arrive jusqu'au sol.
 *
 * C'est une donnée d'entrée, la même pour les trois pratiques : chacune la
 * pèse ensuite à sa façon (`light` dans `WEATHER.weights`).
 */
export const SUNSHINE = {
  /**
   * Part de l'heure au soleil selon l'indice de clarté. Relation mesurée par
   * six postes Météo-France des Alpes qui relèvent à la fois le rayonnement et
   * l'insolation (870 à 1 860 m, 5 400 heures de janvier-février et
   * novembre-décembre 2026) ; elle varie peu d'un poste ou d'un mois à l'autre.
   */
  fracByClearness: [
    [0.175, 0],
    [0.225, 0.01],
    [0.275, 0.02],
    [0.325, 0.06],
    [0.375, 0.13],
    [0.425, 0.29],
    [0.475, 0.48],
    [0.525, 0.63],
    [0.575, 0.75],
    [0.625, 0.9],
    [0.675, 0.95],
    [0.725, 0.98],
    [0.775, 0.99],
  ] as Curve,
  /**
   * Rayonnement hors atmosphère (W/m²) en dessous duquel le soleil est couché
   * ou rasant : l'indice de clarté n'a plus de sens.
   */
  minTerrestrialWm2: 30,
};

/**
 * Secondes de soleil dans l'heure (0 à 3600), d'après le rayonnement reçu au
 * sol et celui reçu au-dessus de l'atmosphère (W/m², moyennes de l'heure).
 */
export const sunshineFromRadiation = (
  swRadWm2: number,
  terrestrialWm2: number,
): number =>
  terrestrialWm2 < SUNSHINE.minTerrestrialWm2
    ? 0
    : 3600 * curve(swRadWm2 / terrestrialWm2, SUNSHINE.fracByClearness);

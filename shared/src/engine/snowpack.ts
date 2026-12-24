import type { HourlyInput } from '../types';

/**
 * Paramètres du modèle de surface de neige.
 *
 * Le modèle est un bilan d'énergie simplifié, dans l'esprit des modèles
 * « indice de température enrichi du rayonnement » (Pellicciotti et al. 2005) :
 * la neige se réchauffe ou se refroidit selon la température humide de l'air,
 * le soleil qu'elle absorbe et la chaleur qu'elle rayonne vers un ciel clair.
 * Ces valeurs sont à ajuster station par station en comparant au terrain.
 */
export const SNOW_PARAMS = {
  /**
   * Pluie ou neige selon la température humide, meilleur séparateur que la
   * température de l'air : tout en neige en dessous, tout en pluie au-dessus.
   */
  snowBelowWetBulbC: 0,
  rainAboveWetBulbC: 1.5,
  /**
   * Part gardée d'une chute prévue par les modèles. Face aux hauteurs mesurées,
   * ils en annoncent environ 1,6 fois plus que mesuré. On en garde un peu plus
   * que la mesure, car la neige au sol se tasse entre deux relevés. Une chute
   * mesurée par un pluviomètre n'est pas réduite : il en manque une partie, ce
   * qui compense déjà.
   */
  forecastSnowFactor: 0.75,
  /** Au-dessus de cette température humide, la neige tombe humide : pas de poudreuse. */
  drySnowMaxWetBulbC: -0.5,

  /** Part du soleil réfléchie par la neige : fraîche, puis vieillie. */
  albedoFresh: 0.85,
  albedoOld: 0.62,
  /** Perte d'albédo par heure sans nouvelle chute. */
  albedoDecayPerHour: 0.0025,
  /** Chaleur rayonnée vers le ciel, par ciel clair et par ciel couvert (W/m²). */
  longwaveLossClear: 70,
  longwaveLossCloudy: 5,
  /** Échange de chaleur avec l'air : base + effet du vent (W/m² par °C). */
  exchangeBase: 8,
  exchangePerKmh: 0.4,

  /**
   * Inertie du manteau : une neige froide doit d'abord être réchauffée à 0 °C
   * avant de s'humidifier. C'est ce qui garde la neige bonne le premier jour
   * d'un redoux.
   */
  warmPerDegreeHour: 0.15,
  coolPerHour: 0.12,
  /** Humidification et regel de la surface, par degré-heure. */
  meltPerDegreeHour: 0.04,
  freezePerDegreeHour: 0.06,
  rainWetnessPerMm: 0.3,
  /** Seuils d'humidité : la poudreuse est perdue, puis la surface est mouillée. */
  moistThreshold: 0.1,
  wetThreshold: 0.3,
  maxWetness: 1.5,

  /**
   * Tassement de la neige fraîche : part conservée chaque heure. Lent par
   * temps froid (~20 % perdus par jour), rapide dès que l'air est doux : la
   * poudreuse ne survit pas à des après-midi à +5 °C, même sans fondre.
   */
  settlePerHourCold: 0.99,
  settlePerHourMild: 0.94,
  settleColdBelowC: -2,
  settleMildAboveC: 4,
  /** Rafales à partir desquelles le vent travaille la neige fraîche, puis effet maximal. */
  driftGustStartKmh: 50,
  driftGustFullKmh: 100,
  driftPerHour: 0.08,
  /** Chute au calme qui recouvre une neige ventée (cm, échelle exponentielle). */
  calmCoverCm: 8,
  /** Neige sèche nécessaire pour recouvrir une croûte (cm). */
  coverCrustCm: 5,

  /** Évolution de la hauteur totale : part d'une chute qui reste une fois tassée. */
  depthGainRatio: 0.6,
  depthMeltCmPerDegreeHour: 0.15,
  depthRainCmPerMm: 0.3,
};

export interface HourlySnow {
  /** Neige tombée dans l'heure (cm) */
  snowCm: number;
  /** Pluie tombée dans l'heure (mm) */
  rainMm: number;
  /** Neige fraîche restée sèche et froide depuis sa chute (cm) */
  powderCm: number;
  /** Neige récente, sèche ou humide, pas encore fondue (cm) */
  freshCm: number;
  /** Humidité de la surface, 0 = sèche */
  wetness: number;
  /** Température de la couche de surface (°C, au plus 0) */
  surfaceTempC: number;
  /** Surface mouillée puis regelée, non recouverte */
  crust: boolean;
  /** Neige fraîche travaillée par le vent, de 0 à 1 */
  drift: number;
  /** Variation cumulée de la hauteur de neige depuis le début (cm) */
  depthDeltaCm: number;
}

/**
 * Centimètres de neige par millimètre d'eau, d'après la densité de la neige
 * fraîche de Hedstrom et Pomeroy (1998) : ρ = 67,9 + 51,25·e^(T/2,59) kg/m³.
 */
export const snowRatio = (tempC: number): number =>
  100 / (67.9 + 51.25 * Math.exp(Math.min(tempC, 2) / 2.59));

/**
 * Part de neige d'après la limite pluie-neige d'un prévisionniste : tout en
 * neige 100 m au-dessus, tout en pluie 200 m en dessous.
 */
export const snowFractionAtMargin = (marginM: number): number =>
  Math.min(1, Math.max(0, (marginM + 200) / 300));

/** Marge au-dessus de la limite pluie-neige pour que la neige tombe sèche (m). */
export const DRY_SNOW_MARGIN_M = 300;

export const snowFraction = (wetBulbC: number): number => {
  const { snowBelowWetBulbC: low, rainAboveWetBulbC: high } = SNOW_PARAMS;
  if (wetBulbC <= low) return 1;
  if (wetBulbC >= high) return 0;
  return 1 - (wetBulbC - low) / (high - low);
};

/**
 * Température « ressentie » par la surface de neige : température humide de
 * l'air, corrigée du soleil absorbé et de la chaleur rayonnée vers le ciel.
 * Par nuit claire elle est bien plus basse que l'air (regel même par temps
 * doux) ; sous les nuages elle suit l'air (pas de regel).
 */
export const surfaceForcingC = (hour: HourlyInput, albedo: number): number => {
  const p = SNOW_PARAMS;
  const clear = 1 - hour.cloudPct / 100;
  const longwaveLoss =
    p.longwaveLossCloudy + (p.longwaveLossClear - p.longwaveLossCloudy) * clear;
  const exchange = p.exchangeBase + p.exchangePerKmh * hour.windKmh;
  return (
    hour.wetBulbC + (hour.swRadWm2 * (1 - albedo) - longwaveLoss) / exchange
  );
};

/**
 * Fait évoluer heure par heure l'état de la surface de neige à une altitude
 * donnée. Les heures doivent être contiguës et dans l'ordre chronologique.
 */
export const simulateSnowpack = (hours: HourlyInput[]): HourlySnow[] => {
  const p = SNOW_PARAMS;
  let powderCm = 0;
  let freshCm = 0;
  let wetness = 0;
  let peakWetness = 0;
  let surfaceTempC = -2;
  let crust = false;
  let drift = 0;
  let albedo = p.albedoOld;
  let depthDeltaCm = 0;

  return hours.map((hour) => {
    // La limite pluie-neige du prévisionniste, quand on l'a, prime sur le modèle.
    const fraction =
      hour.rainSnowMarginM === undefined
        ? snowFraction(hour.wetBulbC)
        : snowFractionAtMargin(hour.rainSnowMarginM);
    const snowCm =
      hour.precipMm *
      fraction *
      snowRatio(hour.tempC) *
      (hour.precipObserved ? 1 : p.forecastSnowFactor);
    const rainMm = hour.precipMm * (1 - fraction);

    const mildness = Math.min(
      1,
      Math.max(
        0,
        (hour.tempC - p.settleColdBelowC) /
          (p.settleMildAboveC - p.settleColdBelowC),
      ),
    );
    powderCm *=
      p.settlePerHourCold +
      (p.settlePerHourMild - p.settlePerHourCold) * mildness;
    freshCm *= p.settlePerHourCold;
    albedo = Math.max(p.albedoOld, albedo - p.albedoDecayPerHour);

    // Bilan d'énergie : réchauffement, humidification, refroidissement, regel.
    const forcingC = surfaceForcingC(hour, albedo);
    if (forcingC > 0) {
      if (surfaceTempC < 0) {
        surfaceTempC = Math.min(
          0,
          surfaceTempC + p.warmPerDegreeHour * forcingC,
        );
      } else {
        wetness += p.meltPerDegreeHour * forcingC;
        depthDeltaCm -= p.depthMeltCmPerDegreeHour * forcingC;
      }
    } else if (wetness > 0) {
      wetness = Math.max(0, wetness + p.freezePerDegreeHour * forcingC);
      if (wetness === 0) {
        if (peakWetness >= p.wetThreshold) crust = true;
        peakWetness = 0;
      }
    } else {
      surfaceTempC += p.coolPerHour * (forcingC - surfaceTempC);
    }

    if (rainMm > 0) {
      wetness += p.rainWetnessPerMm * rainMm;
      surfaceTempC = Math.min(0, surfaceTempC + 1.5 * rainMm);
      depthDeltaCm -= p.depthRainCmPerMm * rainMm;
    }
    wetness = Math.min(wetness, p.maxWetness);
    peakWetness = Math.max(peakWetness, wetness);

    if (wetness >= p.moistThreshold) powderCm = 0;
    // Une surface de nouveau mouillée n'est plus ni fraîche ni une croûte.
    if (wetness >= p.wetThreshold) {
      crust = false;
      freshCm = 0;
    }

    if (snowCm > 0) {
      depthDeltaCm += p.depthGainRatio * snowCm;
      albedo = p.albedoFresh;
      freshCm += snowCm;
      // Une chute, même humide, recouvre la croûte.
      if (freshCm >= p.coverCrustCm) crust = false;
      const dryAir =
        hour.wetBulbC <= p.drySnowMaxWetBulbC &&
        (hour.rainSnowMarginM === undefined ||
          hour.rainSnowMarginM >= DRY_SNOW_MARGIN_M);
      if (dryAir && wetness < p.moistThreshold) {
        powderCm += snowCm;
        drift *= Math.exp(-snowCm / p.calmCoverCm);
      }
    }

    if (powderCm > 2 && hour.gustKmh > p.driftGustStartKmh) {
      const strength = Math.min(
        1,
        (hour.gustKmh - p.driftGustStartKmh) /
          (p.driftGustFullKmh - p.driftGustStartKmh),
      );
      drift = Math.min(1, drift + p.driftPerHour * strength);
    }
    if (powderCm <= 2) drift = 0;

    return {
      snowCm,
      rainMm,
      powderCm,
      freshCm,
      wetness,
      surfaceTempC,
      crust,
      drift,
      depthDeltaCm,
    };
  });
};

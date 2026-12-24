export type Practice = 'nordic' | 'piste' | 'powder';
export const PRACTICES: Practice[] = ['nordic', 'piste', 'powder'];
export const PRACTICE_LABEL: Record<Practice, string> = {
  nordic: 'Ski nordique',
  piste: 'Ski alpin · piste',
  powder: 'Ski alpin · poudreuse',
};
/** Libellé court, là où la place manque. */
export const PRACTICE_SHORT: Record<Practice, string> = {
  nordic: 'nordique',
  piste: 'piste',
  powder: 'poudreuse',
};
/** Suite de « aller faire… » dans la recommandation. */
export const PRACTICE_ACTIVITY: Record<Practice, string> = {
  nordic: 'du ski nordique',
  piste: 'de la piste en ski alpin',
  powder: 'de la poudreuse en ski alpin',
};

export type Origin = 'grenoble' | 'praz';
export const ORIGIN_LABEL: Record<Origin, string> = {
  grenoble: 'Saint-Martin-d’Hères',
  praz: 'Praz-sur-Arly',
};

/** Tranche d'altitude sur laquelle la météo est évaluée. */
export type BandId = 'low' | 'high' | 'nordic';

export type Surface =
  'powder' | 'freshPacked' | 'packed' | 'spring' | 'hard' | 'wet' | 'rain';

export const SURFACE_LABEL: Record<Surface, string> = {
  powder: 'Poudreuse',
  freshPacked: 'Fine couche fraîche',
  packed: 'Froide tassée',
  spring: 'Transformée (regel puis dégel)',
  hard: 'Dure, regelée',
  wet: 'Humide, lourde',
  rain: 'Pluie',
};

/** Échelle européenne du risque d'avalanche. */
export const AVALANCHE_LABEL: Record<number, string> = {
  1: 'faible',
  2: 'limité',
  3: 'marqué',
  4: 'fort',
  5: 'très fort',
};

export type Confidence = 'high' | 'medium' | 'low' | 'trend';
export const CONFIDENCE_LABEL: Record<Confidence, string> = {
  high: 'Fiable',
  medium: 'Assez fiable',
  low: 'Incertain',
  trend: 'Tendance',
};

/**
 * Une heure de météo à une altitude donnée (heure locale Europe/Paris),
 * moyenne de plusieurs modèles météo.
 */
export interface HourlyInput {
  /** `YYYY-MM-DDTHH:00`, heure de Paris */
  time: string;
  tempC: number;
  /** Température humide : tient compte de l'air sec, qui refroidit la neige */
  wetBulbC: number;
  precipMm: number;
  windKmh: number;
  gustKmh: number;
  cloudPct: number;
  cloudLowPct: number;
  sunshineS: number;
  /** Rayonnement solaire reçu (W/m²) */
  swRadWm2: number;
  freezingLevelM: number | null;
  /** Position par rapport à la couche nuageuse (prévision à courte échéance) */
  cloudLayer?: CloudLayer;
  /**
   * Altitude de la tranche moins la limite pluie-neige donnée par le
   * prévisionniste du massif (m) : prime sur la température humide du modèle.
   */
  rainSnowMarginM?: number;
  /** Heure corrigée par un relevé réel d'un poste météo */
  observed?: boolean;
  /** Précipitations mesurées par un pluviomètre, et non prévues */
  precipObserved?: boolean;
  /** Valeur de chaque modèle, pour mesurer leur désaccord */
  members?: {
    sunshineS: (number | null)[];
    precipMm: (number | null)[];
  };
}

/**
 * Où l'on se trouve par rapport aux nuages : ciel dégagé, dans la couche,
 * au-dessus (mer de nuages) ou en dessous.
 */
export type CloudLayer = 'clear' | 'in' | 'above' | 'below';
export const CLOUD_LAYER_LABEL: Record<CloudLayer, string> = {
  clear: 'Ciel dégagé',
  in: 'Dans les nuages',
  above: 'Au-dessus des nuages',
  below: 'Sous les nuages',
};

/** Ciel dominant d'une journée ou d'un créneau, pour les pictogrammes. */
export type SkyKind =
  'sun' | 'partly' | 'cloud' | 'snow' | 'rain' | 'fog' | 'above';
export const SKY_KINDS: SkyKind[] = [
  'sun',
  'partly',
  'cloud',
  'snow',
  'rain',
  'fog',
  'above',
];
export const SKY_LABEL: Record<SkyKind, string> = {
  sun: 'Soleil',
  partly: 'Éclaircies',
  cloud: 'Couvert',
  snow: 'Neige',
  rain: 'Pluie',
  fog: 'Dans les nuages',
  above: 'Mer de nuages en dessous',
};

/** Hauteur de neige mesurée en un point (poste météo ou bulletin de station). */
export interface SnowPoint {
  name: string;
  lat: number;
  lon: number;
  altM: number;
  depthCm: number;
  /** Heure du relevé (heure de Paris) */
  time: string;
  kind: 'post' | 'station';
}

/** Relevé horaire d'un poste météo (heure de Paris). */
export interface ObservedHour {
  time: string;
  tempC?: number;
  humidityPct?: number;
  precipMm?: number;
  windKmh?: number;
  gustKmh?: number;
  snowDepthCm?: number;
  /** Secondes de soleil dans l'heure, mesurées par quelques postes seulement */
  sunshineS?: number;
}

/** Série de relevés d'un poste météo proche d'une station. */
export interface WeatherPostSeries {
  id: string;
  name: string;
  altM: number;
  lat?: number;
  lon?: number;
  hours: ObservedHour[];
}

/** Fenêtre horaire `[début, fin[` en heures locales. */
export type HourWindow = [fromHour: number, toHour: number];

/** Résumé d'une journée sur une tranche d'altitude. */
export interface BandDay {
  altM: number;
  /**
   * Risque d'avalanche (1 à 5) à cette altitude : bulletin Météo-France du
   * massif, à défaut celui de la station. Connu pour aujourd'hui et demain.
   */
  avalancheRisk?: number;
  surface: Surface;
  /** Neige fraîche restée sèche et froide, skiable en poudreuse (cm) */
  powderCm: number;
  /** Neige fraîche travaillée par le vent, de 0 (intacte) à 1 */
  drift: number;
  /** Humidité de la surface en début d'après-midi, de 0 (sèche) à 1 */
  wetness: number;
  /** Cumul de neige de 8 h la veille à 8 h le jour même (cm) */
  snow24hCm: number;
  snow72hCm: number;
  /** Neige tombant pendant la journée de ski, 8 h–17 h (cm) */
  snowDayCm: number;
  rainDayMm: number;
  precipDayMm: number;
  tMinNightC: number;
  tMaxDayC: number;
  tMeanDayC: number;
  gustMaxKmh: number;
  windMeanKmh: number;
  /** Part d'ensoleillement entre 9 h et 16 h, de 0 à 1 */
  sunFrac: number;
  /** Hauteur de neige estimée : mesure du bulletin + évolution prévue (cm) */
  depthCm: number | null;
  freezingLevelM: number | null;
  /** Note météo de 0 à 100, selon que l'on skie en alpin ou en nordique */
  weather: { alpine: number; nordic: number };
  /** Meilleur créneau de la journée */
  bestWindow: { alpine: HourWindow; nordic: HourWindow };
  /** Les modèles météo divergent nettement sur cette journée */
  modelsDisagree: boolean;
  /** Position dominante par rapport aux nuages, si elle est connue */
  cloudLayer?: CloudLayer;
}

/** Un créneau de la journée : mêmes mesures qu'un jour, sur trois heures. */
export interface BandSlot extends BandDay {
  window: HourWindow;
}

export interface SlotForecast {
  window: HourWindow;
  practices: Partial<Record<Practice, PracticeScore>>;
  bands: Partial<Record<BandId, BandSlot>>;
}

export type SlopeLevel = 'green' | 'blue' | 'red' | 'black';
export const SLOPE_LEVELS: SlopeLevel[] = ['green', 'blue', 'red', 'black'];

/** Relevé du jour publié pour une station (bulletin d'enneigement). */
export interface StationObservation {
  source: string;
  fetchedAt: string;
  /** Date du relevé (YYYY-MM-DD, heure de Paris) */
  date: string;
  depthTopCm?: number;
  depthBottomCm?: number;
  altTopM?: number;
  altBottomM?: number;
  /** Part du domaine alpin ouverte, de 0 à 100 */
  openPct?: number;
  avalancheRisk?: { min: number; max: number };
  snowLabel?: string;
  nordicSlopes?: { open: number; total: number };
  /** Domaine alpin déclaré fermé par la station */
  closed?: boolean;
  /** État du domaine déclaré par la station : ouvert, en partie, fermé */
  status?: 'open' | 'partial' | 'closed';
  /** Pistes alpines et remontées ouvertes */
  slopes?: { open: number; total: number };
  lifts?: { open: number; total: number };
  slopesByLevel?: Partial<Record<SlopeLevel, { open: number; total: number }>>;
  /** Pistes damées parmi celles dont l'état est déclaré */
  grooming?: { groomed: number; declared: number };
  /** Date de la dernière chute de neige déclarée (YYYY-MM-DD) */
  lastSnowfall?: string;
  /** Fiche d'origine à citer quand la source l'exige */
  sourceUrl?: string;
}

/**
 * Fiche descriptive d'une station (skiradar.fr) : taille du domaine, fond,
 * forfaits, plan des pistes. Change rarement, contrairement au bulletin.
 */
export interface StationFacts {
  source: string;
  /** Fiche d'origine, à citer */
  sourceUrl?: string;
  /** Km de pistes alpines de la station seule */
  slopesKm?: number;
  /** Domaine relié et ses km de pistes */
  linked?: { name: string; km: number };
  lifts?: number;

  pass?: {
    season?: string;
    name?: string;
    dayAdult?: number;
    dayChild?: number;
    sixDaysAdult?: number;
    url?: string;
  };
  trailMapUrl?: string;
  /** Jours skiables par hiver en moyenne, au poste de mesure le plus proche */
  skiableDays?: { mean: number; period?: string; post?: string };
  skiSchool?: { name: string; url?: string };
}

export interface PracticeScore {
  /** Note finale de 0 à 100 */
  score: number;
  snowScore: number;
  weatherScore: number;
  /** Facteur d'enneigement de base, de 0 à 1 */
  baseFactor: number;
  surface: Surface;
  reasons: string[];
  warnings: string[];
}

export interface DayForecast {
  date: string;
  leadDays: number;
  confidence: Confidence;
  bands: Partial<Record<BandId, BandDay>>;
  practices: Partial<Record<Practice, PracticeScore>>;
  /** Détail matin / midi / après-midi, pour les trois prochains jours */
  slots?: SlotForecast[];
}

export interface StationForecast {
  stationId: string;
  observation?: StationObservation;
  /**
   * D'où vient la hauteur de neige : le bulletin de la station, ou à défaut
   * une estimation d'après les postes de mesure voisins.
   */
  depthSource?: 'bulletin' | 'massif' | 'posts';
  /** Postes météo dont les relevés réels ont corrigé les derniers jours */
  weatherPosts?: { name: string; altM: number; lastTime: string }[];
  days: DayForecast[];
}

/** Calcul d'un modèle météo : quand la prévision lue a été faite. */
export interface ModelRun {
  /** Nom affiché : « Météo-France », « ICON », « ECMWF » */
  label: string;
  /** Heure de départ du calcul (ISO, UTC) */
  runAt: string;
}

export interface Forecast {
  generatedAt: string;
  /** Date du jour à Paris au moment du calcul */
  today: string;
  sources: Record<string, { fetchedAt: string; runs?: ModelRun[] }>;
  stations: StationForecast[];
}

/** Série horaire d'une tranche d'altitude, des derniers jours aux prochains. */
export interface DetailSeries {
  altM: number;
  /** Première heure de la série (`YYYY-MM-DDTHH:00`, heure de Paris) */
  start: string;
  tempC: number[];
  snowCm: number[];
  rainMm: number[];
  windKmh: number[];
  gustKmh: number[];
  /** Ensoleillement de l'heure, de 0 à 100 */
  sunPct: number[];
  /** Poudreuse : neige fraîche restée sèche et froide (cm) */
  powderCm: number[];
  /** Neige récente, sèche ou humide, pas encore fondue (cm) */
  freshCm: number[];
  /** Hauteur totale estimée (cm) */
  depthCm: (number | null)[];
  /** Position par rapport aux nuages (vide si inconnue) */
  cloudLayer: (CloudLayer | '')[];
  /** Nombre d'heures, depuis le début, corrigées par des relevés réels */
  observedHours: number;
}

/** Résumé d'une journée de relevés d'un poste météo. */
export interface PostDay {
  date: string;
  tMinC?: number;
  tMaxC?: number;
  precipMm?: number;
  gustMaxKmh?: number;
  /** Hauteur de neige au sol en fin de journée */
  snowDepthCm?: number;
  /** Neige tombée dans la journée, d'après la hausse de la hauteur mesurée */
  freshCm?: number;
}

export interface PostDetail {
  name: string;
  altM: number;
  latest?: ObservedHour;
  days: PostDay[];
}

/**
 * Bulletin d'estimation du risque d'avalanche de Météo-France pour un massif,
 * rédigé chaque après-midi par un prévisionniste nivologue. Heures locales.
 */
export interface MassifBulletin {
  massifId: number;
  massif: string;
  issuedAt: string;
  /** Jour couvert par le bulletin (YYYY-MM-DD) */
  validDate: string;
  /** Risque sur 5 : sous l'altitude charnière, au-dessus, et maximum */
  risk: {
    low: number;
    high?: number;
    splitAltM?: number;
    max: number;
    comment?: string;
  };
  /** Risque maximal annoncé pour le lendemain du jour couvert */
  nextDay?: { date: string; max: number };
  /**
   * Risque du bulletin précédent : le bulletin de l'après-midi couvre le
   * lendemain, celui de la veille reste valable pour la journée en cours.
   */
  previous?: { date: string; risk: MassifBulletin['risk'] };
  summary?: string;
  stability?: string;
  /** Qualité de la neige, en clair */
  quality?: string;
  /** Limite de l'enneigement skiable par versant */
  snowLine?: { northM?: number; southM?: number };
  depths: { altM: number; northCm: number; southCm: number }[];
  /** Neige fraîche par jour à `freshAltM` : mesurée, puis prévue */
  freshAltM?: number;
  fresh: { date: string; minCm: number; maxCm: number }[];
  /** Semaine écoulée puis prévision, toutes les six heures */
  weather: {
    time: string;
    iso0M?: number;
    rainSnowLimitM?: number;
    seaOfCloudsM?: number;
    windKmh?: number;
    windAltM?: number;
  }[];
}

/** Tout ce qu'on sait d'une station : fichier chargé par sa fiche. */
export interface StationDetail {
  /** Bulletin Météo-France du massif, s'il a pu être lu */
  massif?: MassifBulletin;
  stationId: string;
  generatedAt: string;
  today: string;
  series: Partial<Record<BandId, DetailSeries>>;
  /** Jours écoulés, rejoués avec les relevés réels */
  history: { date: string; bands: Partial<Record<BandId, BandDay>> }[];
  posts: PostDetail[];
  /** Fiche descriptive de la station, si elle est connue */
  facts?: StationFacts;
}

/** Grille régulière de la carte : centres des mailles, du sud-ouest au nord-est. */
export interface MapGrid {
  lat0: number;
  lon0: number;
  dLat: number;
  dLon: number;
  rows: number;
  cols: number;
  /**
   * Mailles calculées : une chaîne par rangée (du sud au nord), « 1 » pour une
   * maille calculée. Sans masque, toute la grille l'est.
   */
  mask?: string[];
}

/** Un créneau de la journée sur la carte (8 h–11 h, 11 h–14 h, 14 h–17 h). */
export interface SnowMapSlot {
  window: HourWindow;
  /** Neige tombée pendant le créneau (cm), par maille */
  snowCm: number[];
  /** Ciel dominant du créneau, indice dans `SKY_KINDS`, par maille */
  sky: number[];
}

export interface SnowMapDay {
  date: string;
  /** Neige tombée sur trois jours, ce jour compris (cm), par maille */
  freshCm: number[];
  /**
   * Ciel dominant, indice dans `SKY_KINDS`, par maille : sur les heures de
   * ski (8 h–17 h) quand elles sont connues, sinon sur toute la journée.
   */
  sky: number[];
  /** Détail des trois créneaux, pour les trois premiers jours */
  slots?: SnowMapSlot[];
}

/** Couches de la carte, publiées en fichier statique. */
export interface SnowMap {
  generatedAt: string;
  today: string;
  grid: MapGrid;
  elevM: number[];
  /** Neige au sol estimée d'après les mesures (cm), par maille */
  depthCm: number[];
  days: SnowMapDay[];
  /** Mesures ayant servi à l'estimation */
  points: SnowPoint[];
}

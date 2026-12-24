# Où skier

**[ou-skier.fr](https://ou-skier.fr)** — où aller skier, quel jour, et pour
quelle pratique, dans les Alpes du Nord et du Sud.

Le site répond à une question : « Où skier depuis chez moi ce matin, demain,
ce week-end ? ». Pour chacune des 46 stations suivies et pour les seize
prochains jours, il note les conditions de trois pratiques — ski nordique,
ski alpin sur piste, ski alpin en poudreuse — puis recommande la sortie qui
offre le meilleur compromis entre la qualité attendue et le temps de route.

- **Une recommandation par jour**, détaillée en trois créneaux (matin, midi,
  après-midi) pour les trois prochains jours, avec la raison de chaque note :
  état de la neige, météo, vent, risque d'avalanche.
- **Un point de départ au choix** parmi plus de 200 villes et les stations
  elles-mêmes ; les temps de route tiennent compte des cols fermés l'hiver.
- **Une carte** de la neige au sol, de la neige fraîche et du ciel.
- **Une fiche par station** : conditions du moment, relevés réels des postes
  météo voisins, pistes ouvertes, bulletin d'avalanche du massif, évolution
  des jours passés et à venir.

C'est un projet personnel, sans compte ni publicité, utilisable sur mobile et
installable comme une application. Les notes sont des estimations calculées à
partir de données publiques : elles aident à choisir, elles ne remplacent ni
le bulletin d'avalanche ni les informations des stations.

### Sources des données

- [Open-Meteo](https://open-meteo.com) : prévisions météo (modèles
  Météo-France, ICON et européen).
- [Météo-France](https://meteo.data.gouv.fr) : relevés horaires des postes
  (open data) et bulletins d'estimation du risque d'avalanche.
- [skiradar.fr](https://skiradar.fr) : pistes et remontées ouvertes.
- Skipass : bulletins d'enneigement des stations.
- [OpenStreetMap](https://www.openstreetmap.org) : fond de carte, et
  itinéraires calculés avec [Valhalla](https://valhalla1.openstreetmap.de).
- [geo.api.gouv.fr](https://geo.api.gouv.fr) : liste des communes.

## Principe

### Architecture technique

![Architecture technique](docs/diagrams/architecture.png)

### Du relevé à la recommandation

![Du relevé à la recommandation](docs/diagrams/fonctionnel.png)

Les schémas sont éditables avec
[Épure](https://www.npmjs.com/package/@theodo-group/epure)
(`npx -y @theodo-group/epure docs/diagrams/<nom>.epr.d2`). Après une
modification, régénérer l'image :
`npx -y @theodo-group/epure export docs/diagrams/<nom>.epr.d2 -o docs/diagrams/<nom>.png`.

En bref :

- Un réveil horaire lance la Lambda `collect`, qui lit les sources arrivées à
  échéance, calcule les notes et publie sur S3 `data/forecast.json` (notes),
  `data/stations/<id>.json` (fiche détaillée : séries horaires, jours écoulés,
  relevés) et `data/map.json` (couches de la carte).
- La page ne charge que des fichiers statiques via CloudFront. Il n'y a ni
  API ni URL de fonction : rien de coûteux ne peut être déclenché depuis le
  navigateur.
- Chaque source a ses propres créneaux de lecture
  (`src/functions/collect/sources/registry.ts`) : Open-Meteo quatre fois par
  jour, les bulletins Skipass et SkiRadar deux fois le matin, les relevés
  horaires réels de Météo-France (open data) une fois le matin.
  Le détail — quelle source est lue à quelle heure, quels fichiers sont
  republiés, ce qui reste manuel — est dans
  [docs/mises-a-jour.md](docs/mises-a-jour.md).
- Le bulletin d'une station réunit SkiRadar (pistes et remontées ouvertes,
  damage, hauteurs — données réutilisées avec la mention « skiradar.fr ») et
  Skipass (risque d'avalanche, pistes de fond). Un domaine déclaré fermé
  plafonne les notes d'alpin. La même lecture SkiRadar donne la fiche de la
  station (km de pistes, forfaits, plan des pistes, jours skiables),
  publiée avec son détail (`data/stations/<id>.json`).
- La hauteur de neige part du bulletin, puis suit les variations réellement
  mesurées par le poste le plus proche en altitude ; le modèle ne prend le
  relais qu'après la dernière mesure.
- Pour les trois prochains jours, chaque journée est détaillée en trois
  créneaux (8 h–11 h, 11 h–14 h, 14 h–17 h), et le profil vertical des nuages
  de Météo-France dit si l'on skie dans la couche, au-dessus ou en dessous.
- Les jours déjà écoulés sont rejoués avec les relevés réels des postes
  météo proches (`weatherPosts` dans le catalogue), pas avec le modèle.
- Le bulletin d'avalanche de Météo-France, rédigé chaque après-midi par un
  prévisionniste pour chaque massif, prime sur les modèles là où il se
  prononce (`bulletin.ts`) : limite pluie-neige (semaine écoulée et
  prévision), mer de nuages, risque d'avalanche par altitude, enneigement.
  Il demande une clé d'API gratuite (voir « Clé Météo-France »).
- La carte (`snowMap.ts`) a trois couches sur une grille d'environ 2,5 km,
  limitée aux mailles de montagne proches d'une station (`mapMask.ts`) :
  neige au sol (estimée d'après les hauteurs mesurées par les postes
  Météo-France et les bulletins, selon l'altitude), neige fraîche sur trois
  jours et ciel du jour (modèle Open-Meteo). Le fond de carte vient des tuiles
  OpenStreetMap, chargées directement par le navigateur.
- Quand le bulletin d'une station ne donne pas de hauteur de neige, elle est
  estimée de la même façon d'après les postes voisins.
- Chaque matin, les prévisions archivées sont comparées aux relevés des postes
  (`verification.ts`) : température, rafales, soleil, précipitations et neige,
  du jour même au surlendemain. Voir
  [docs/mises-a-jour.md](docs/mises-a-jour.md#vérification-des-prévisions).
- Le calcul est fait de fonctions pures dans `shared/src/engine` :
  1. `snowpack.ts` fait évoluer la surface de neige heure par heure par un
     bilan d'énergie simplifié (température humide, soleil absorbé,
     rayonnement vers le ciel clair, inertie du manteau froid) ;
  2. `weather.ts` note la météo heure par heure et retient le meilleur créneau ;
  3. `daily.ts` résume chaque journée par tranche d'altitude, avec une hauteur
     de neige calée sur le bulletin de la station ;
  4. `score.ts` note chaque pratique avec son propre barème (`SCORING`).
- Le classement (`shared/src/planning.ts`) est fait dans le navigateur : il
  dépend du point de départ. Il donne, par jour, la meilleure station de
  chaque pratique et la pratique la plus adaptée ; une station plus lointaine
  n'est préférée que si le gain de note justifie la route en plus.
- Le point de départ se choisit dans une table statique des temps de route
  (`frontend/src/origins.json`, produite par `pnpm origins`), chargée
  seulement à l'ouverture de la recherche. Rien de ce qui est calculé côté
  serveur n'en dépend ; les derniers départs choisis, la discipline préférée
  et les stations favorites restent dans le navigateur.
- L'interface utilise [daisyUI](https://daisyui.com), des composants en CSS
  posés sur Tailwind ; le thème est dans `frontend/src/index.css`. Ses rôles et
  ses règles d'usage : voir [docs/design-system.md](docs/design-system.md).
- L'accueil, le classement et la fiche d'une station lisent tous leurs notes par
  `frontend/src/moment.ts`, pour ne jamais se contredire.

## Commandes

```bash
pnpm install
pnpm collect:local          # lit les sources échues, écrit frontend/public/data/forecast.json
pnpm collect:local --force  # relit tout
pnpm collect:prod           # lance la collecte de prod tout de suite (options : docs/mises-a-jour.md)
pnpm dev:front              # http://localhost:3000
pnpm test:all               # format, types, tests
pnpm origins                # recalcule la table des temps de route (plusieurs heures)
pnpm run deploy             # déploiement manuel (stage prod, eu-north-1, profil AWS ou-skier-sst)
```

SST ne sait pas lire une session `aws login`. Le profil `ou-skier-sst`
la lui relaie ; à déclarer dans `~/.aws/config` :

```ini
[profile ou-skier-sst]
credential_process = aws configure export-credentials --profile ou-skier --format process
region = eu-north-1
```

Quand la session expire : `aws login --profile ou-skier`.

### Intégration et déploiement continus

- **CI** (`.github/workflows/ci.yml`) : format, types et tests sur chaque PR.
- **CD** (`.github/workflows/deploy.yml`) : à chaque push sur `main`, la CI
  puis `pnpm run deploy`. Le job se connecte à AWS par OIDC : aucune clé
  dans GitHub. Il endosse le rôle `ou-skier-github-deploy`, qui n'accepte
  que les workflows de ce dépôt lancés depuis `main`.
- Le fournisseur OIDC et le rôle sont déclarés dans `infra/github.ts`, avec
  le stage prod. Le tout premier déploiement qui les crée se fait depuis un
  poste (`pnpm run deploy`) ; la CI prend le relais ensuite.

## Intégrer une station

Les stations sont intégrées une par une. Dans `shared/src/stations.ts`,
ajouter la fiche avec `enabled: true`, lancer `pnpm collect:local`, puis
comparer ce qui est calculé à la réalité avant de passer à la suivante. Les
réglages à ajuster sont dans `SNOW_PARAMS` (neige) et `SCORING` (barèmes).
Relancer ensuite `pnpm origins` pour ses temps de route, refaire le masque de
la carte si elle est loin des autres, déployer, puis lancer
`pnpm collect:prod` pour ne pas attendre le prochain réveil. La procédure
complète, et ce qu'il faut relancer après un changement de calcul, est dans
[docs/mises-a-jour.md](docs/mises-a-jour.md#forcer-une-mise-à-jour).

## Limites actuelles

- La météo est une moyenne de trois modèles (Météo-France, ICON, européen).
  Quand ils divergent, la journée est signalée comme incertaine. Pour la
  température (`temperature.ts`), ICON compte double et prend toute la place
  en altitude, où les deux autres sont trop froids.
- Les modèles annoncent trop de neige : une chute prévue est réduite d'un quart
  (`forecastSnowFactor`), une chute mesurée non. Il en reste un peu plus que ce
  que mesurent les postes, et de grosses chutes peuvent être sous-estimées.
- Température et rafales prévues ne sont pas corrigées d'après les postes
  voisins. Essayé sur 16 postes : les rafales se dégradent, trop liées à
  l'endroit exact, et la limite pluie-neige est moins bien placée.
- Une pluie ou une chute de neige vue par un seul des trois modèles n'est pas
  retenue (`precip.ts`) : elle compte seulement dans leur désaccord.
- Le soleil est déduit du rayonnement d'ICON et du modèle européen
  (`sunshine.ts`), avec une relation calée sur les relevés de six postes : la
  durée de soleil d'Open-Meteo et le rayonnement de Météo-France sont trop
  optimistes en montagne. La carte suit la même règle avec ICON seul, pour
  tenir dans le quota : son ciel peut différer un peu de celui des stations.
- Les pluviomètres des postes captent mal la neige : une chute en altitude
  peut manquer dans les jours rejoués alors que la hauteur mesurée monte.
- Les réglages (`SNOW_PARAMS`, `WEATHER`, `SCORING`) sont calés sur une seule
  semaine à Chamrousse ; la « semaine de référence » des tests en garde la trace.
- Les temps de route sont calculés une fois, cols fermés l'hiver exclus : ils
  ignorent le trafic et les fermetures ponctuelles (avalanches, chutes de
  neige).
- Les coordonnées des stations sont approximatives.
- Le quota gratuit d'Open-Meteo est presque entièrement consommé par la
  carte : voir [docs/mises-a-jour.md](docs/mises-a-jour.md).

## Clé Météo-France

Les bulletins d'avalanche passent par l'API publique de Météo-France, gratuite
mais à clé personnelle :

1. créer un compte sur <https://portail-api.meteofrance.fr>, s'abonner à l'API
   « Bulletin Risque Avalanche (BRA) » et générer une clé d'API ;
2. en local : copier `.env.example` en `.env`, y coller la clé, puis lancer
   `pnpm collect:local --force` ;
3. en production : `pnpm sst secret set MeteoFranceApiKey <clé> --stage prod`.

Sans clé, cette source est simplement ignorée et le reste fonctionne.

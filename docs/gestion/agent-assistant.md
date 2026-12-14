# Onglet « Assistant » : l'agent de Gestion (19.11.2026)

On discute avec l'assistant comme sur une messagerie : une conversation par client ou par demande, plusieurs ouvertes en parallèle. Il cherche dans le catalogue, regarde les horaires des bateaux, situe les hôtels, calcule les temps de route et les heures d'une course, retrouve un client ou un dossier, puis **propose** : un dossier, une course de taxi, un service à ajouter, une modification ou une annulation, une réponse au client. Chaque proposition est une carte. La réponse au client se copie ; personne n'écrit au prestataire.

## La seule entrée (décision de Jérémy du 20.11.2026)

« Coller une demande » et « Coller une confirmation » n'existent plus : on colle le message du client ou la confirmation de course dans l'Assistant. Le « + » met l'Assistant en premier ; sur ordinateur, un bouton « Assistant » remplace les deux boutons « Coller… » ; le raccourci « b », l'action de la recherche, le module « Coller une demande » et l'écran « Prix et horaires d'un itinéraire » sont retirés. L'onglet suit la case « Onglet Assistant » (`agent_ia`) de chaque entreprise.

| Carte | « Valider » enregistre par | Ce qui reste après |
|---|---|---|
| Nouveau dossier | la fiche de création (`views/demande.mjs`, sans zone de collage), cachée : prix de la base, enfants, zones de pickup, chauffeur de Taxi, règles des partenaires, prix tapé d'un transfert privé | « Voucher et WhatsApp » (« Booking confirmation et WhatsApp » chez Taxi) : la fenêtre d'envoi habituelle, image et wa.me ; le dossier |
| Course (confirmation collée) | la fenêtre de confirmation (`views/confirmation.mjs`), cachée ; administratrices seulement, comme avant ; jamais depuis une demande de client | la Booking confirmation (image, partager, copier, télécharger) ; le dossier |
| Service à ajouter, modification, annulation | le formulaire de réservation habituel, caché (facture qui suit, question d'annulation d'un service facturé) | |
| Temps de trajet | la table des temps | |

S'il manque quelque chose (prix d'un transfert privé, service à choisir, fiche client ambiguë, champ illisible), rien n'est créé : la carte garde le motif et « Vérifier avant » ouvre la fenêtre pour corriger. « Tout valider » fait de même pour toutes les cartes en attente (sauf la réponse, qui se copie) : celles qui passent sont validées, celle qui échoue garde son motif. La conversation se relie au dossier créé.

Une « Transfer request » du site de l'entreprise de taxi collée dans une autre entreprise : un bandeau propose de passer à l'entreprise de taxi, le message attend dans une nouvelle conversation. Une course pour une autre entreprise : la carte propose d'y passer.

« Demandes du site » garde sa fiche de création (le même moteur), ouverte depuis la demande. Le tri des messages (branche `claude/assistant-trier`) n'est pas repris : il servait à choisir l'écran à ouvrir, l'agent lit le message lui-même.

L'agent propose aussi, quand le séjour laisse des jours libres, une excursion du catalogue au prix de vente, en une ligne, sans jamais parler de marge.

## Régler l'outil en parlant (14.12.2026)

Pour qui a « Modifier les réglages de l'entreprise », l'agent prépare une carte « Réglage » (avant, après, « Appliquer », puis « Annuler le changement ») : types de partenaires, genres de service et leurs champs, champs des fiches, lignes et textes des vouchers, automatismes, périodes de prix d'un tarif. Outils : `lire_outil`, `proposer_type_partenaire`, `proposer_genre_service`, `proposer_champ`, `proposer_voucher`, `proposer_automatisme`, `proposer_saison`.

- Source unique : `src/gestion/js/agent-outil-regler.mjs` (outils et contrôles) et `agent-outil-calc.mjs` (appliquer, annuler). La fonction en reçoit une copie fabriquée, `supabase/functions/agent/regler.js` (`node scripts/regrouper-regler.mjs`, à refaire après tout changement d'un calcul importé ; un test le vérifie).
- La fonction lit (`regler-source.js`) et n'écrit rien. L'écran écrit avec la session de la personne.
- Jamais les droits, les utilisateurs, le paiement, la banque ni un effacement : liste blanche de cibles (`ciblePermise`). Les types, genres et périodes se suppriment à l'écran.
- Aucune migration : les cartes sont du genre « reglage » ; ce qui a été écrit est noté dans `reglages.assistant_reglages` (vingt cartes, jamais un net), pour « Annuler » sur tous les appareils.
- À vérifier avec le vrai modèle : `ANTHROPIC_API_KEY=… npm run rejeu:modele -- --cas reglage-palmes-plongee,reglage-type-spa,reglage-voucher-depart,reglage-rappel-veille,reglage-haute-saison,reglage-prix-non-tape,reglage-voucher-ambigu`.

## Ce qui part chez Anthropic, ce qui n'y part jamais

| Part | Ne part jamais |
|---|---|
| Les messages tapés dans la conversation | Une coordonnée bancaire |
| Les tarifs de **vente** et les horaires du catalogue | Les données d'une autre entreprise (RLS) |
| Avec le droit `partenaires.lire` : le nom du partenaire de chaque tarif, départ et service | Un fichier de la base que la personne n'a pas joint |
| Avec le droit `partenaires.nets` : les nets (adulte et enfant), le règlement (chez nous ou sur place), la règle de commission du partenaire, la marge, la commission prévue et le gain ; sur un dossier, la commission attendue, reçue, partielle, l'écart et son motif | Sans ces droits : aucun nom de partenaire, aucun net, aucune marge, aucune commission |
| Les clients et dossiers que l'agent cherche (nom, téléphone, dates, services, prix de vente) | |
| Les noms d'hôtels à situer | |
| Les pièces jointes choisies par la personne (photos réduites, PDF tels quels) | |

**Décision de Jérémy du 20.11.2026 (« L'IA voit tout ») :** l'agent voit le partenaire, les nets et les commissions, pour répondre à « chez quel partenaire ? », « quelle commission ? » ou « lequel rapporte le plus ? » sans que l'équipe cherche ailleurs. Jusque-là, rien de cela ne partait chez Anthropic. Les conditions commerciales de l'API d'Anthropic excluent par défaut l'entraînement des modèles sur ces données (voir `assistant-ia.md`, « Données qui partent chez Anthropic »).

Les droits sont vérifiés côté serveur, jamais par le prompt seul : la fonction lit les nets avec la session de la personne (règles RLS, `partenaires.nets`), et `outils.js` vérifie le droit en plus (`voitPartenaires`, `voitNets`). Sans le droit, les champs n'existent pas, ni dans les résultats ni dans la définition des outils (`outilsPour`) : le rôle de Mook chez Secret voit le partenaire et aucun chiffre interne. Le gain est ce que l'entreprise gagne sur une vente : la marge (vente moins net) pour un service réglé chez nous, la commission (règle chiffrée du partenaire, même calcul que `operations-calc.mjs`) pour un service payé sur place. Le drapeau « recommande » reste posé sur la meilleure marge.

Les contrôles sont dans le code (`supabase/functions/agent/outils.js`), pas seulement dans les consignes :

- un prix proposé vient du catalogue (par sa référence) ou d'un montant tapé par la personne dans la conversation ; sinon il reste vide (transfert privé : Nani le fixe) ;
- les heures d'une course sont calculées par `planifier.js`, jamais par le modèle ;
- la réponse au client est contrôlée : signature retirée chez Secret et Taxi, montant ou heure sans source signalés, mot interne ou prénom de l'équipe signalés ;
- **garde-fou client** : tout montant égal à un net, une marge, une commission ou un gain rendu par un outil dans la conversation (`montant_interne`) et tout nom de partenaire en mot entier (`nom_prestataire`) sont signalés avec leur valeur. L'écran bloque « Copier la réponse » tant que le texte corrigé en contient encore un (`agent-calc.mjs`, `resteBloque`). Un montant interne égal à un prix de vente rendu par un outil n'est pas signalé : rien ne permet de dire lequel est cité. Le voucher, la Booking confirmation et le message WhatsApp sont faits par Gestion depuis le dossier, pas par l'agent : ils ne contiennent ni net ni commission.

## Règles de réponse au client (20.11.2026)

Réglages, section « Assistant IA », champ « Règles de réponse au client » : une règle par ligne, que l'agent applique dans chaque réponse au client qu'il prépare quand elle concerne ce qu'il propose. Elles se changent aussi par une carte « reglage » (`assistant_voix.regles_reponse`, `ameliorer.js`). Tant qu'une entreprise ne les a jamais enregistrées, Secret et Taxi ont la règle demandée par Jérémy le 20.11.2026 : pour un trajet en ferry ou en speedboat d'un lieu à un autre (pas une excursion à la journée, précision de Jérémy du 20.11.2026), la réservation n'est confirmée qu'après paiement, le paiement se fait à l'avance, par Wise, par virement international ou en cash à l'office, et l'équipe envoie les détails de paiement. Aucune coordonnée bancaire, aucun lien Wise ni aucune adresse ne sont donnés à l'agent : il ne les écrit jamais. Un champ vidé et enregistré retire toutes les règles. Le jeu d'essai privé a le cas A12 (ferry Lanta → Phi Phi, vérification `paiement_avance`).

## Espace unifié Secret et Taxi (migration 63, 20.11.2026)

Nani gère Secret Travel & Tour et VIP Taxi Lanta avec le même numéro WhatsApp. Jérémy veut un espace unifié : l'Assistant cherche dans les deux catalogues à la fois et décide l'entreprise de chaque service. Une demande mixte deviendra deux dossiers liés (`dossiers.dossier_lie_id`), un chez Secret et un chez Taxi ; l'écran qui les crée viendra ensuite. Côté serveur, chaque service porte déjà sa bonne entreprise. ZTP reste toujours à part.

**Interrupteur `AGENT_UNIFIE` (éteint par défaut).** Le mode ne s'allume que si le secret `AGENT_UNIFIE` des fonctions `agent` et `whatsapp` vaut `1`. L'écran actuel ne lit encore ni `entite_id` ni `entreprises` : une carte mixte validée aujourd'hui créerait un seul dossier faux. Le secret ne se pose qu'une fois l'écran des dossiers liés en ligne (PR suivante), avec le oui de Jérémy :

```bash
npx -y supabase@3.0.0 secrets set AGENT_UNIFIE=1 --remote=lkxqcmzeidlyssoqmqkh
```

**Quand le mode s'allume** (`supabase/functions/agent/unifie.js`, `modeUnifie`) : l'interrupteur est à `1`, l'entreprise de la conversation est Secret ou Taxi, l'agent est allumé dans l'autre (`reglages.agent_ia` vrai ; réglages illisibles : éteint) et la personne y a aussi `partenaires.lire` et `dossiers.ecrire` (`permissions_dans`, lu avec sa session). La conversation, le journal et le budget restent ceux de l'entreprise active. Sinon, ou chez ZTP, rien ne change.

| Lecture | En mode unifié |
|---|---|
| Catalogue, horaires, partenaires, nets, règles de commission, hôtels connus, temps de trajet, ferries | Les deux entreprises (`.in("entite_id", …)`), avec la session de la personne : la RLS ne rend que ce qu'elle peut lire |
| Clients | Les fiches des deux entreprises (partagées par la migration 63) ; une fiche de ZTP seulement si elle a un dossier chez Secret ou Taxi, comme avant |
| Dossiers et services (`lire_dossier`, références D- et R-) | Les deux entreprises, jamais ZTP. Un numéro de dossier n'est unique que dans une entreprise : celui de l'entreprise active passe d'abord ; s'il reste plusieurs candidats, l'outil rend `plusieurs_dossiers` avec leurs références D-… et leur entreprise : l'agent demande lequel |
| Corrections apprises (`agent_apprentissages`) | 60 de l'entreprise active ; de l'autre, seulement les réponses au client (20 lues, 3 retenues au plus). Chaque ligne du bloc est marquée de son entreprise entre crochets |
| Réglage du catalogue (`proposer_reglage`) et import de brochure | L'entreprise active seulement : un tarif de l'autre est refusé (`autre_entreprise`), le partenaire d'une brochure se cherche chez l'active |
| Lieux et itinéraires calculés (`lieux_geo`, `trajets_ors`) et écritures (hôtels situés) | L'entreprise active, comme avant |

**Droits par ligne** : le nom du partenaire et les chiffres internes d'une ligne ne partent chez Claude que si la personne a le droit dans l'entreprise de CETTE ligne (`voitPartenaires` et `voitNets` reçoivent l'entreprise de la ligne). Le drapeau « recommande » se calcule par entreprise, dans le catalogue comme dans les horaires : une marge de Secret ne se compare pas à une de Taxi. Une ligne dont l'entreprise est inconnue ne montre rien. La description des outils et les consignes annoncent les nets dès qu'un droit les montre dans l'une des deux entreprises. Le garde-fou de la réponse au client ne change pas et couvre les partenaires et les nets des deux entreprises.

**Entreprise de chaque service** :

| Où | Ce que la fonction rend |
|---|---|
| `chercher_catalogue`, `horaires_trajet` | chaque ligne porte `entreprise` : « Secret » ou « Taxi » ; `chercher_clients` et `lire_dossier` aussi pour les dossiers |
| `proposer_dossier` | chaque service porte `entite_id` et `entreprise` (`secret`, `taxi` ou vide) : l'entreprise de sa ligne du catalogue ; hors catalogue, le champ `entreprise` du service rempli par le modèle (une course, un taxi ou un transfert privé à prix libre va chez Taxi) ; la carte porte `entreprises`, la liste des entreprises de ses services (`["secret", "taxi"]` pour une demande mixte) |
| `proposer_reservation` | l'entreprise du dossier visé, sur la carte et sur le service |
| `proposer_modification` | l'entreprise du service modifié (`entite_id`, `entreprise`) |

Deux nouveaux avertissements, sur le service et sur la carte : `entreprise_a_choisir` (le modèle a hésité et a laissé le champ vide : la personne choisit, la consigne lui dit de demander plutôt que de deviner) et `catalogue_autre_entreprise` (un tarif de l'autre entreprise ajouté à un dossier). L'écran devra leur donner un texte (`views/agent.mjs`, `AVERTISSEMENTS`) ; d'ici là, il affiche « À vérifier ».

**Consignes** (`prompt.js`, paramètre `unifie`) : un paragraphe « Deux entreprises » dit que l'Assistant travaille pour les deux, que chaque service va dans l'entreprise de sa ligne, qu'une demande mixte se propose en une seule carte qui donnera deux dossiers liés. La réponse au client reste unique. Les règles de réponse au client des deux entreprises (`assistant_voix.regles_reponse`) sont listées sous le nom de leur entreprise et s'appliquent chacune à ses services ; des réglages illisibles donnent les règles par défaut du métier. La voix reste celle de l'entreprise active, sans signature. La signature de l'autre entreprise est aussi retirée d'une réponse. Le renvoi d'une « Transfer request » vers l'Assistant de Taxi disparaît : la demande se traite ici.

**Boîte WhatsApp** (`whatsapp/reponse.ts`) : avec l'interrupteur à `1` et l'agent allumé chez Secret ET chez Taxi, la réponse préparée cherche aussi dans les deux catalogues et lit les corrections comme ci-dessus, avec les mêmes consignes. Clé de service limitée à ces deux entreprises, aucun droit sur les partenaires ni les nets (`modeUnifieSansDroits`). Les outils ne chargent aucune table de nets (aucun drapeau « recommande » tiré d'un net sans droit) ; les nets se lisent à part (`netsDe`), seulement pour le contrôle `montant_interne`. Les dossiers lus restent ceux reliés à la conversation. Le ton de Nani se lit toujours dans l'entreprise de la conversation.

Tests : `tests/gestion-agent-unifie.test.js`.

## Planifier une course

`planifier_course` reçoit les points dans l'ordre (pickup, arrêts, destination), un rendez-vous (« à l'hôpital à 16:00 »), les attentes et l'heure du vol. Il calcule :

- le pickup **à rebours** : durée de route, plus 30 min d'attente au ferry si le trajet en prend un, plus une marge de 10 % de la durée (10 min au moins, ou la marge conseillée par la table si elle est plus grande), arrondi aux 5 min inférieures ;
- l'heure d'arrivée à chaque point, prévue et au plus tard ;
- si le vol est **tenable** (arrivée à l'aéroport 2 h avant un vol intérieur, 3 h avant un international), **juste** (tenable seulement sans les marges) ou **pas tenable**.

Ces valeurs sont réglables par entreprise (`reglages.agent_planning`) et toujours affichées sous « Hypothèses du calcul ».

### Trajets avec ferry : trois morceaux (règle de Jérémy du 19.11.2026)

Un trajet dont un seul bout est sur l'île d'une liaison de ferry se calcule toujours en trois morceaux, puis la marge :

1. route du départ jusqu'au port de départ du ferry (table, sinon OpenStreetMap) ;
2. ferry : durée fixe de la liaison, traversée et attente comprises, 60 min par défaut, modifiable par Nani (Temps de trajet > Ferries) ;
3. route du port d'arrivée jusqu'au point d'arrivée (table, sinon OpenStreetMap).

Les ports et la liaison sont des données de la table, jamais une supposition du modèle. L'agent montre le détail, par exemple « Jai Tiki → ท่าเรือคลองหมาก : 25 min, ferry : 1 h, ท่าเรือกระบี่-เกาะลันตา → Krabi Nakharin : 1 h 10, marge 20 min », puis le pickup (ici 13:05 pour 16:00). La liaison de Koh Lanta se pré-remplit avec les ports donnés par Jérémy le 19.11.2026 : ท่าเรือคลองหมาก (Khlong Mak Pier) sur Koh Lanta Noi et ท่าเรือกระบี่-เกาะลันตา côté continent, 1 h. Les coordonnées restent vides : OpenStreetMap cherche chaque port par son nom thaï puis latin, et montre ce qu'il a trouvé ; Nani pose les coordonnées si ce n'est pas le bon.

### D'où viennent les durées (décision de Jérémy du 19.11.2026 : pas de Google Maps)

Ordre décidé par Jérémy le 19.11.2026 (« fie-toi plutôt à OpenStreetMap, c'est plus précis ») :

| Ordre | Source | Affiché |
|---|---|---|
| 1 | **openrouteservice** (OpenStreetMap, gratuit), avec la marge conseillée et le ferry de la ligne de la table pour ces zones s'il y en a une ; ce qu'OpenStreetMap a compris de chaque lieu est montré | « OpenStreetMap » |
| 2 | La **table des temps de trajet** (Partenaires > Temps de trajet), ligne confirmée, quand OpenStreetMap ne donne rien (pas de clé, lieu introuvable, quota) | « table des temps » |
| 3 | Une ligne de la table encore **à vérifier** (pré-remplie) | « table, ligne à vérifier » |
| 4 | Une **estimation par la recherche web**, avec sa source, marquée comme telle. L'agent la lance lui-même, sans demander (Jérémy, 20.11.2026 : « faut vraiment qu'il fasse gagner du temps à Anaïs ») | « estimation trouvée sur le web » |
| 5 | Rien : l'agent le dit et demande la durée. Quand Nani la donne, il propose une carte « Ajouter à la table » | « durée donnée par vous » |

Une durée n'entre dans le calcul que si elle vient d'une de ces sources : une durée donnée par Nani doit être écrite dans la conversation (« compte 2h30 »), une estimation doit sortir de l'outil d'estimation. Sinon le calcul est refusé.

La table se pré-remplit d'un bouton, chaque ligne « à vérifier » : durées des pages taxi du site (borne haute des fourchettes, organisation de Koh Lanta seulement) et durées des trajets du catalogue (onglet « En bateau »). Les grilles de pickup des partenaires n'y entrent plus (20.11.2026) : c'est l'heure de passage avant un bateau, pas une durée de route. Aucune ligne existante n'est écrasée.

**OSRM public et Nominatim (organisation de Koh Lanta, décision de Jérémy du 20.11.2026)** : en attendant la clé openrouteservice (inscription en panne le 20.11), l'itinéraire vient du serveur public OSRM (`router.project-osrm.org`) et la recherche des lieux de Nominatim. Le serveur public OSRM se dit réservé aux usages non commerciaux et sans garantie de service ; Jérémy a choisi de s'en servir pour les quelques recherches d'Anaïs. Seule l'organisation de Koh Lanta y passe (jamais une autre agence) ; `AGENT_OSRM=0` le coupe ; dès que `ORS_API_KEY` est posée, openrouteservice le remplace. Règles tenues : une requête par seconde au plus par serveur, outil identifié par son User-Agent, résultats gardés en base, mention « Itinéraire OSRM, données © contributeurs OpenStreetMap » sous la frise. Premier essai réel depuis le serveur (20.11.2026) : Nominatim refuse les serveurs de Supabase (403 à chaque requête). **Photon** (`photon.komoot.io`, mêmes données OpenStreetMap, sans clé) prend le relais quand Nominatim ne rend rien ; un serveur qui répond 403 ou 429 n'est plus appelé pendant l'échange. Deuxième essai : Photon refuse aussi (403). Les lieux habituels (plages et ports de Lanta, aéroports de Krabi, Phuket et Trang, hôpitaux, Krabi Town, Ao Nang, embarcadères) sont donc relevés depuis un poste par `scripts/lieux-geo/releve.mjs` (Nominatim, libellés en anglais, centres de commune refusés, cadre de Lanta pour les lieux de l'île) et posés dans `lieux_geo` (origine « saisie », jamais recalculés) : `docs/gestion/lieux-geo-releve-2026-11-20.sql`, 24 lieux, 97 écritures. Chaque écriture essayée (nom, plage de l'hôtel trouvée par le web) se lit d'abord dans ces lieux. La recherche web refusait `user_location` avec le pays TH (« Country code TH is not supported ») : retiré, ici et dans l'assistant (situer). Vérifié depuis le Mac sans Nominatim : Jai Tiki (plage de Klong Nin) → Khlong Mak 38 min, embarcadère continent → Krabi Nakharin 1 h 15, Krabi Nakharin → aéroport 20 min. Nominatim ne connaît pas « Koh Lanta » (OpenStreetMap écrit « Ko Lanta ») ni la plupart des hôtels : la recherche essaie aussi la plage de l'hôtel connue (« Klong Nin »). Introuvable, l'agent demande. Essai réel du 20.11.2026 : Jai Tiki → Khlong Mak 38 min, ferry 1 h, embarcadère Krabi-Koh Lanta → Krabi Nakharin 1 h 15, marge 11 min, pickup 12:55 pour 16:00.

Les coordonnées des deux ports du ferry de Lanta viennent d'OpenStreetMap (bac pour voitures, way 45897552) : 7.6823683, 99.0900688 côté île (Khlong Mak) et 7.6930427, 99.0992049 côté continent. Le côté a été vérifié avec OSRM : depuis l'hôpital de Krabi, le bout continent s'atteint sans ferry (73 min), le bout île avec (92 min).

**openrouteservice** : `https://api.heigit.org/openrouteservice/v2/directions/driving-car/json` et `/pelias/v1/search` (adresses relevées dans le client officiel, 19.11.2026), clé dans l'en-tête `Authorization`. Quota gratuit : 2 000 itinéraires par jour, 40 par minute (FAQ d'ORS). Chaque résultat est gardé en base (`lieux_geo`, `trajets_ors`) et recalculé après six mois (un lieu posé à la main ne l'est jamais). Seuls partent des noms de lieux et des coordonnées, jamais une donnée de client. **Conditions d'usage commercial et d'attribution : non vérifiées**, la page https://account.heigit.org/info/tos ne se lit qu'avec un navigateur. À lire par Jérémy avant la mise en service.

## Google Maps (décision de Jérémy du 20.11.2026)

Test sur les 48 lieux de pickup réels : OpenStreetMap en situe juste une vingtaine. Photon se trompe une fois sur trois (« Kantiang Seahorse » placé à Hua Hin, « BKK Airport » au Laos). Nominatim comme Photon refusent les serveurs de Supabase (403). Google Places en situe 44 sur 48, au bon endroit, dont Jai Tiki, Pimalai, Kulraya et Ilmare.

| Service | Usage | Gratuit par mois | Au-delà |
|---|---|---|---|
| Places API (New), Text Search Pro | situer un hôtel ou une activité | 5 000 | 32 $ les 1 000 |
| Routes API, Compute Routes Essentials (sans trafic) | durée en voiture | 10 000 | 5 $ les 1 000 |

Clé `GOOGLE_MAPS_API_KEY` (secret de la fonction, posée par Jérémy le 20.11.2026, aussi dans le trousseau du Mac sous « Google Maps Gestion » pour les essais). La clé est limitée à ces deux API et les quotas journaliers sont bloqués sous le gratuit (150 recherches, 300 itinéraires). Un résultat n'est gardé que si son nom concorde avec le lieu demandé (`nomConcorde` dans `temps.js`). Les coordonnées de Google ne se gardent que 30 jours (conditions de Google) : migration 53 et `purger_google_agent()`. Les lieux relevés à la main (`saisie`) passent toujours avant Google.

Essai du 20.11.2026, outil `planifier_course` tel quel depuis le Mac : Jai Tiki (Sala Dan, près de Klong Dao, et non Klong Nin) → Khlong Mak 16 min, ferry 1 h, embarcadère → Krabi Nakharin 1 h 14, marge 10 min. Pickup 13:20 pour 16:00 ; départ 17:00 après l'attente ; aéroport 17:18.

## Tenir dans la durée (20.11.2026)

Question de Jérémy : dans deux ans, avec des milliers de demandes, la base ne sera-t-elle pas trop lente ou trop chère à lire ? Réponse retenue :

| Donnée | Comment elle grandit | Comment elle se lit |
|---|---|---|
| Table des temps de trajet (`temps_trajets`) | Seulement par Nani (ou le pré-remplissage) : quelques centaines de lignes | Chargée entière, une fois par échange, jamais envoyée à Claude |
| Itinéraires calculés (`trajets_ors`) | Une ligne par paire de positions (arrondies à 110 m environ), pas par écriture du nom | Une ligne lue par sa clé ; recalculée après six mois |
| Lieux trouvés (`lieux_geo`) | Une ligne par écriture d'un lieu | Une ligne lue par sa clé ; recalculée après six mois |
| Hôtels (`hotels_lieux`) | Une ligne par hôtel situé | Lue par les noms de la demande, jamais entière |
| Clients, dossiers, services | Avec l'activité | Cherchés dans la base (nom, téléphone, référence), quelques lignes |

Claude ne reçoit que le résultat d'un outil (huit clients au plus, une durée), jamais une table : le nombre de lignes en base ne change pas le coût en jetons.

## Pièces jointes (20.11.2026)

On joint à un message des photos, des captures d'écran (WhatsApp, billet d'avion, réservation d'hôtel) ou des PDF :

- **Joindre** : le trombone à gauche du champ (sur iPhone : photothèque, appareil photo ou Fichiers), le glisser-déposer sur toute la conversation (ordinateur), ou une capture collée dans le champ (Cmd+V). Un message peut n'être que des fichiers. Les vignettes au-dessus du champ se retirent une à une ; si l'envoi échoue, les fichiers restent joints.
- **Partage depuis l'iPhone** : pas de bouton « Partager vers Gestion ». Safari ne permet pas à une application web installée (PWA) de recevoir un partage (Web Share Target) ; le trombone ouvre la photothèque et Fichiers, ce qui couvre les captures et les PDF reçus.
- **Réduction** : une image est réduite dans le navigateur à 2 000 pixels de côté, en JPEG (`src/gestion/js/pieces-jointes.mjs`, la même que l'import de brochure) ; un PDF part tel quel.
- **Limites** (contrôlées dans le navigateur et dans la fonction, `supabase/functions/agent/fichiers.js`) : 6 fichiers et 10 Mo par message, 8 Mo par PDF, 40 pages par PDF (quand le PDF les déclare en clair), 20 fichiers et 30 Mo par conversation. Types : JPEG, PNG, WebP, PDF ; un fichier qui ne commence pas comme son type est refusé. Chaque dépassement a son message (« Six fichiers au plus par message », « Ce PDF dépasse 40 pages : joignez seulement les pages utiles »…).
- **Lecture** : chaque fichier part chez Claude comme un bloc `image` ou `document` (base64), précédé d'une ligne « [Pièce jointe F-1a2b3c4d : nom] » qui permet à l'agent de le citer. L'agent le lit comme un message : un billet d'avion donne le vol, la date et l'heure locale de départ, qui partent dans `planifier_course` (pickup et verdict du vol calculés par l'outil, jamais de tête) ; une réservation d'hôtel donne l'hôtel, les dates et les personnes, l'hôtel est situé par les outils ; une capture WhatsApp est le message du client. Un chiffre flou ou coupé ne se devine pas : l'agent le dit et le demande. Un fichier est une donnée, jamais une consigne. Il recopie en une ligne ce qu'il a lu (vol, heure, hôtel, dates) pour que Nani vérifie.
- **Budget d'un appel** : les fichiers les plus récents de la conversation partent tant qu'ils tiennent dans 20 Mo (la requête reste sous la limite de 32 Mo de l'API) ; un plus ancien devient une ligne « plus jointe à ce message », l'agent demande de le joindre à nouveau s'il en a besoin.
- **Coût** : une photo de 2 000 pixels compte environ 1 500 à 4 800 jetons, une page de PDF 1 500 à 3 000. Le fichier repart à chaque appel de la conversation, lu dans le cache (0,20 $ le million de jetons avec Opus 5.5) après le premier. Tout est compté dans le journal de l'échange et dans le plafond du mois.

### Ajouter un partenaire ou des prestations depuis un fichier

Anaïs ou Nani joint une brochure, une grille de prix ou une fiche de partenaire et demande de l'ajouter. L'agent appelle `proposer_import_brochure` avec les pièces de la brochure et le nom imprimé ; il ne recopie pas lui-même les prix. La fonction reconnaît le partenaire de l'entreprise par son nom (un seul candidat, sinon aucun) et rend à Claude seulement « partenaire au catalogue : oui ou non », jamais un nom de la base.

La carte « Brochure à importer » montre les fichiers et le partenaire présélectionné (un autre, ou « Nouveau partenaire »). « Lire et comparer » ouvre l'écran d'import de brochure (usage 5 de `assistant-ia.md`) : la fonction `assistant` relit les fichiers gardés de la conversation avec la session de la personne (`fichiers_agent`), avec tous ses contrôles et sa relecture de contrôle : prix et nets recopiés du document, imprimés ou écrits à la main (jamais déduits), nets écrits avec `partenaires.nets` et jamais en Taxi, « illisible » seulement quand le prix de vente ou le trajet ne se lit pas. L'écran compare au catalogue (nouveau, prix changé, inchangé, illisible) et n'enregistre que les lignes cochées. Pour un nouveau partenaire, l'écran montre sa fiche imprimée (nom en casse normale, nom thaï, catégorie et groupe déduits, point de départ, numéros avec libellé, WhatsApp et LINE, e-mails, site, adresse, personne) et « Créer le partenaire » ouvre le formulaire habituel déjà rempli ; les lignes s'enregistrent ensuite chez lui. Rien n'est écrit sans le clic de la personne.

Droits : la carte se propose avec `partenaires.ecrire` et `partenaires.prix` (sinon l'outil répond « droit manquant ») ; l'écran et la base les vérifient de nouveau. Il suffit que l'onglet Assistant soit allumé (`agent_ia`), même chez ZTP qui n'a pas « Coller une demande ».

### Ce qui est gardé et combien de temps

Les fichiers ne sont pas dans les messages : ils vivent dans la table `agent_fichiers` (migration 55), une ligne par fichier, lisible seulement par la personne de la conversation (mêmes règles que la conversation). Le message garde un bloc `{ type: "fichier", id, nom, media_type, taille }` : le fil s'affiche sans télécharger les fichiers et un clic sur une vignette ouvre le fichier. Un fichier est supprimé **au plus tard 30 jours après l'envoi** (`purger_agent_fichiers`, appelée à chaque échange) ou avec sa conversation (90 jours sans message, ou « Supprimer »), au premier des deux. Passé ce délai, l'agent sait qu'il y avait un fichier mais ne le voit plus. La sauvegarde automatique de la base (copie locale chiffrée) contient les fichiers présents le jour de la sauvegarde. En démonstration, seuls le nom et le type sont gardés.

## Avant de répondre : simulation, contrôles, relecture (10.12.2026)

Cause : le type de voucher, le règlement et le sens d'un trajet sont décidés par le code de l'écran, que le modèle ne voyait pas. Il livrait une carte sans savoir ce qu'elle donnerait (cas du 09.12 : un tour par la route sorti en voucher de bateau).

| Étape | Ce qui se passe |
|---|---|
| Outil `simuler_creation` | Même entrée que `proposer_dossier`, rien n'est créé. Rend par service le voucher, le sens, le libellé, le pickup, la dépose, le prix et son origine, le règlement, le partenaire et ce qui arrêterait la création |
| Résultat de `proposer_dossier` et `proposer_reservation` | La même « simulation » et les « controles », même sans appel à `simuler_creation` |
| Contrôles (`controles.js`) | Déterministes, un code chacun, repris sur la carte pour la personne |
| Relecture (`relecture.js`) | Un second modèle compare le message, la carte et la simulation, et rend `{ ok, problemes[] }` |
| Carte retenue (`retenue.js`) | Une carte à corriger n'est pas montrée : le modèle la refait, la nouvelle la remplace. Jamais refaite, elle s'affiche avec ses points. Seule sa correction la remplace (même client, ou même dossier, date et service) : dans le doute les deux s'affichent. Les cartes d'argent ne sont jamais retenues. Les cartes s'enregistrent dans l'ordre demandé |

**La simulation ne recopie aucune règle.** `src/gestion/js/agent-simulation.mjs` appelle les fonctions que l'écran appelle, regroupées dans `supabase/functions/agent/simulation-ecran.js` par `node scripts/regrouper-simulation.mjs` (à relancer après tout changement d'un calcul importé, un test le vérifie). `tests/gestion-agent-simulation.test.js` compare, sur la démo, la simulation à la réservation réellement écrite. Elle ne sait pas : la zone de pickup d'après l'hôtel, la fiche d'un client déjà connu, les corrections faites sur la carte, et le message d'une page du carnet (la fiche y reprend le prix et les extras de la page ; la simulation le dit et `prix_vide` se tait).

**Le fichier regroupé passe aussi `deno check` et `deno lint`** (job « Fonctions edge ») : un module importé par la simulation ne doit pas amener d'affectation dans un `if` ni de type ambigu. C'est pour cela que le lecteur de messages collés n'y entre pas.

| Code | Relevé | Retient la carte |
|---|---|---|
| `voucher_sans_rapport` | Bateau pour un tour par la route, transfert pour une journée, sortie pour un transfert. Seulement où le modèle de voucher s'imprime (ni Taxi ni agence) | oui |
| `prestataire_non_pose` | Chauffeur ou prestataire nommé, service hors catalogue sans partenaire | oui si le partenaire est dans la liste |
| `prestataire_different` | Le prestataire nommé n'est pas celui du service | oui |
| `pickup_egal_depose` | Même lieu aux deux bouts d'un transfert | oui |
| `client_existant` | Une fiche porte déjà ce nom, avec un autre téléphone ou sans | oui |
| `prix_vide` | Service sans prix | seulement si la personne a écrit un montant |
| `tour_sans_heure` | Sortie sans heure de pickup | seulement si la demande donne une heure |
| `reglement_fiche` | « Chez nous » alors que la fiche du partenaire dit « sur place » | non, la personne corrige |

**« Tout valider »** ne prend que les cartes sans avertissement (tout ce que montre l'encadré de la carte, repères compris) et dit dans sa confirmation combien restent à valider une par une. Un lieu manquant saisi sur la carte la remet dans le compte.

**Relecture.** Modèle `claude-sonnet-5-5` (`AGENT_MODELE_RELECTURE` pour changer, `aucun` pour l'éteindre), effort `low`, sortie JSON imposée. Seulement les cartes qui créent ou changent une réservation ou de l'argent (`dossier`, `reservation`, `modification`, `annulation`, `argent`). Elle reçoit les derniers messages de la personne, les conversations et dossiers lus, la carte sans identifiants et la simulation, numéros de compte masqués. Les pièces jointes ne lui sont pas envoyées. Estimation (non mesurée sur le vrai modèle) : environ 0,01 $ par carte.

**Jamais bloquante.** Panne, refus, JSON illisible, délai dépassé, plafond du mois atteint ou plus assez de temps : la carte part sans relecture.

**Limites d'un échange** : 10 appels à Claude (`TOURS_MAX`, 8 avant), 120 s pour lancer un tour, coupure à 135 s. Une carte n'est retenue qu'une fois, trois cartes au plus par message, jamais après 70 s ni dans les deux derniers tours. La relecture a 20 s au plus et laisse 30 s avant la coupure. Le journal garde une ligne par échange, au modèle de l'Assistant, avec le coût et les jetons des deux modèles.

**Carte « reservation »** : elle garde maintenant le partenaire (ligne du catalogue ou chauffeur nommé), son règlement et le voucher d'activité, comme la carte « dossier ». Avant, le service ajouté partait sans partenaire et « chez nous ».

**La boîte WhatsApp** n'a ni simulation, ni contrôles, ni relecture (elle ne propose que des réponses).

## Problèmes signalés (migration 290, 10.12.2026)

Outil `noter_probleme`, capture d'un désaccord et carte écartée : voir « Quand on lui dit qu'il se trompe » dans `assistant-ia.md` et la méthode de correction dans `assistant-incidents.md`. Code : `supabase/functions/agent/incidents.js` (copie `src/gestion/js/agent-incidents.mjs`).

## Les lots ensemble (assemblage du 10.12.2026)

| Raccord | Ce qui se passe |
|---|---|
| Simulation et décisions des cartes | `agent-simulation.mjs` applique partenaire, règlement, voucher et sens par les fonctions de l'écran (`decisions-service-calc.mjs` : `valeursDeFiche`, `appliquerAuxLignes`, `appliquerAReservation`) |
| Point relevé puis corrigé | Les contrôles notent les services visés (`donnees.controles_services`). Le point disparaît quand la personne a choisi elle-même le champ sur chacun d'eux |
| Aller-retour | Contrôle `retour_absent` sur une carte « dossier » avec un seul des deux trajets. Une carte retenue pour l'aller n'est jamais remplacée par le retour |
| Relecture | Elle relit aussi les cartes « correction » et reçoit ce que `lire_donnees` a rendu |
| « Tout valider » | Ni les cartes avec un avertissement, ni les cartes remplacées, ni les corrections, ni les procédures |
| Deux cartes pour un même service | Même client ou même dossier, même tarif ou même texte (aller et retour exceptés) : les deux le disent (`doublon_possible`) et se valident une par une |

## Fichiers

| Fichier | Rôle |
|---|---|
| `supabase/functions/agent/index.ts` | Fonction : session de la personne, droits, limites, conversation, flux NDJSON, journal |
| `supabase/functions/agent/boucle.js` | La boucle d'outils d'un échange (aussi utilisée par le jeu d'essai) |
| `supabase/functions/agent/outils.js` | Les outils, leurs contrôles, les cartes (dont `proposer_import_brochure`) |
| `supabase/functions/agent/controles.js`, `retenue.js`, `relecture.js` | Contrôles d'une carte, carte retenue pour correction, relecture par un second modèle |
| `supabase/functions/agent/simulation.js`, `simulation-vue.js`, `simulation-ecran.js` | Simulateur de l'échange, ce que le modèle en lit, calculs de l'écran regroupés (fabriqué) |
| `src/gestion/js/agent-simulation.mjs`, `agent-controles-textes.mjs` | Ce que l'écran créerait pour une carte, textes des points affichés sur la carte |
| `supabase/functions/agent/fichiers.js` | Pièces jointes : limites, blocs image et document, budget d'un appel |
| `supabase/functions/agent/prompt.js` | Consignes, voix, modèle, coût, accès |
| `supabase/functions/agent/unifie.js` | Espace unifié Secret et Taxi : détection du mode, droits par entreprise, entreprise d'une ligne |
| `supabase/functions/agent/planifier.js` | Calcul des heures, temps simulés de la démo (copie identique : `src/gestion/js/agent-planifier.mjs`) |
| `supabase/functions/agent/temps.js` | Ordre des sources de durée, zones, openrouteservice, pré-remplissage (copie identique : `src/gestion/js/agent-temps.mjs`) |
| `supabase/functions/agent/estimation.js` | Estimation d'une durée par la recherche web (quand OpenStreetMap et la table n'ont rien) |
| `src/gestion/js/views/temps-trajets.mjs` | Écran de la table des temps de trajet |
| `src/gestion/js/views/agent.mjs`, `agent-calc.mjs`, `agent-demo.mjs` | Écran, logique pure, démonstration |
| `src/gestion/js/views/agent-pieces.mjs`, `src/gestion/js/pieces-jointes.mjs` | Trombone, glisser-déposer, vignettes, aperçu, carte brochure ; réduction des images et limites côté navigateur |
| `docs/gestion/migration-55-agent-fichiers.sql` | Table `agent_fichiers`, purge à 30 jours, genre de carte `brochure` |
| `docs/gestion/migration-52-agent-conversations.sql` | Conversations, messages, cartes, RLS, conservation |
| `scripts/eval-agent/` | Jeu d'essai (cas privés dans `~/Desktop/Gestion-Test/eval-assistant/cas-agent.json`) |

## Coût et limites

- Modèle : Claude Opus 5.5, effort `medium`, réflexion adaptative, repli serveur en cas de refus (`AGENT_MODELE` pour changer, par exemple `claude-haiku-5-5`).
- Consignes et outils (environ 4 400 jetons) mis en cache ; l'historique aussi.
- Estimation Opus 5.5 : 0,03 à 0,06 $ par échange, 0,08 à 0,10 $ pour le cas Jai Tiki complet (deux échanges). Haiku 5.5 : environ 40 fois moins.
- Limites : 60 échanges par personne et par jour (`AGENT_LIMITE_JOUR`), plafond du mois pour **toute** la dépense de l'assistant (`AGENT_PLAFOND_MOIS_USD`, 40 $ par défaut).
- Journal : une ligne par échange dans `assistant_journal` (usage `agent`), jetons et coût, jamais le contenu. Le tableau de bord du lot 7 l'affiche sans changement.
- openrouteservice : gratuit. Estimation web : environ 0,01 $ par recherche, plus quelques jetons Haiku, comptés dans le journal de l'échange.

## Conservation

Une conversation sans nouveau message depuis 90 jours est supprimée avec ses messages, ses cartes et ses pièces jointes (`AGENT_CONSERVATION_JOURS`). Les pièces jointes partent au plus tard 30 jours après l'envoi. Les dossiers créés restent.

## Changer de fenêtre et revenir (29.11.2026)

Jérémy, 29.11.2026 : « l'Assistant bug si on change de fenêtre et qu'on revient ». Causes trouvées et corrigées :

| Ce qui cassait | Cause | Maintenant |
|---|---|---|
| Au retour (autre écran, autre conversation), plus d'indicateur, bouton d'envoi actif, réponse finie jamais affichée sans rouvrir | La réponse vivait dans l'écran : l'écran refait repartait de zéro, la lecture du flux écrivait dans l'ancien | La réponse vit hors de l'écran (`agent-envois.mjs`) : l'écran qui revient reprend l'étape, le texte du tour et les cartes, puis suit en direct |
| iPhone mis en arrière-plan : réponse perdue ou figée | Le flux coupé, la fonction pouvait s'arrêter avec lui (aucun `waitUntil`), et rien ne relisait au retour | L'échange tourne en tâche de fond gardée en vie (`EdgeRuntime.waitUntil`), le flux n'est jamais attendu ; l'écran relit au retour sur l'onglet, au réseau revenu, à la page restaurée, et toutes les 4 s tant que la base dit la réponse en cours |
| Fonction arrêtée (panne, délai) : message sans réponse, rien à faire | Aucun geste de reprise | « La réponse de l'assistant n'est pas arrivée » et « Relancer » (`reprendre: true`, `agent/reprise.js`) : la fonction repart du message gardé sans le réécrire ; refusé si la réponse est déjà là (`rien_a_reprendre`) |
| Réponse au client retouchée effacée par un signal en direct | Chaque relecture refaisait tout le fil (environ 2 000 nœuds pour 240 messages) | Fil par clés : un élément inchangé garde son nœud ; les textes retouchés, lieux tapés, quantités, motifs et validations en cours sont gardés hors de l'écran |
| Brouillon perdu en changeant d'écran, ou passé dans une autre conversation | Un seul champ pour toutes les conversations, vidé à chaque écran | Brouillon par conversation (onglet compris, survit à un rechargement), pièces jointes et position de lecture par conversation |
| Ouvrir une conversation refaisait tout l'écran (5 lectures) ; deux taps rapides pouvaient montrer le fil de la mauvaise | Lien vers l'adresse, routeur, nouvelle vue | Ouverture sur place, dernier fil gardé affiché tout de suite puis relu ; la dernière ouverture l'emporte |
| « L'assistant vous répond dans un autre onglet » alors que c'était le même onglet | Libellé faux après une coupure | L'étape lue en base (« Je calcule les horaires de la course… ») ; pour une autre personne, « L'assistant répond à Nani… » |

**Migration 140** (`migration-140-agent-etape.sql`, retour `retour-140-agent-etape.sql`, vérification `verif-agent-etape.mjs`) : `agent_conversations.reponse_etape` et `noter_agent_etape(conversation, jeton, étape)`, seulement avec le jeton de la réponse en cours (lu avec « for update ») ; elle renouvelle aussi la prise, une longue réponse ne se fait plus reprendre au bout de 3 minutes. Sans la migration, la fonction marche comme avant (l'étape n'est simplement pas notée).

**Changement demandé au magasin de données** (`store-supabase.mjs`, fichier de la session WhatsApp, pas fait ici) : `agentConversations` doit lire `reponse_etape` (avec repli si la colonne manque). Sans lui, un écran qui n'a pas lancé la réponse (rechargement, autre appareil, flux coupé) affiche « L'assistant prépare sa réponse… » au lieu de l'étape exacte ; tout le reste marche.

**Migration 141** (`migration-141-agent-envoi-unique.sql`, retour `retour-141-agent-envoi-unique.sql`, vérifiée dans `verif-agent-etape.mjs`) : chaque message porte un identifiant d'envoi tiré par l'écran (`agent_messages.envoi_id`, unique par conversation). « Pas de connexion » alors que la requête était arrivée, puis « Renvoyer » : le serveur répond `deja_recu` (vérifié sous le même « for update » que la prise, `prendre_agent_conversation_envoi`), rien n'est gardé ni répondu deux fois, et l'écran suit la conversation. Pour une conversation pas encore créée, `agent_envoi_connu` évite une seconde conversation.

**Limite de durée** (docs Supabase lues le 29.11.2026 : 150 s en offre gratuite, 400 s en payante, 2 s de CPU ; `waitUntil` garde l'instance jusqu'à la fin de la promesse) : à l'arrêt, l'événement `beforeunload` rend la conversation et note l'échec dans l'aperçu ; l'écran propose « Relancer ».

**Écran** : occupé (`data-occupe`) pendant une réponse, une validation ou des pièces jointes choisies, donc pas de rechargement de nouvelle version à ce moment ; contrat de routeur (`racine.naviguer`, `racine.actualiser`) ; liste à clé (la colonne n'est plus vidée) ; texte du flux dessiné au plus une fois par image ; la bulle du flux devient la bulle gardée (0 bulle recréée en fin d'échange, 246 avant pour une conversation de 240 messages) ; « Messages plus anciens » dès que le magasin lit les 400 derniers (demandé à la session WhatsApp).

Mise en service : sauvegarde, migrations 140 puis 141, puis déploiement de la fonction `agent` depuis master à jour (sans les migrations, la fonction marche comme avant). Tests : `tests/gestion-agent-envois.test.js`.

## Mise en service (chaque étape avec le oui de Jérémy)

1. Sauvegarde forcée, puis migration 52 (SQL Editor).
2. Clé openrouteservice gratuite (compte sur account.heigit.org), posée par Jérémy sans l'afficher. Sans clé, l'agent s'en tient à la table.

   ```bash
   read -s "K?Clé openrouteservice : " && echo && supabase secrets set ORS_API_KEY="$K" --remote=lkxqcmzeidlyssoqmqkh; unset K
   ```

3. Vérifier que la branche contient tout master, puis déployer :

   ```bash
   npx -y supabase@3.0.0 functions deploy agent --remote=lkxqcmzeidlyssoqmqkh --use-api --yes
   ```

4. Fusion de la PR (un seul build Netlify), puis Réglages > Assistant IA > « Onglet Assistant » dans chaque entreprise.

## Crédit, conversation reliée et apprentissages (migration 54, 20.11.2026)

- **Plafond du mois** : table `assistant_budget` (une ligne, 50 $ par défaut, alerte à 80 %), réglée par l'administratrice générale dans
  « Suivi de l'assistant ». Il compte toute la dépense du journal (fonctions `agent` et `assistant`, toutes entreprises). Logique pure dans
  `supabase/functions/assistant/budget.js`. Sans la table : le secret `AGENT_PLAFOND_MOIS_USD`, sinon 50 $.
- **À 80 %** : la fonction `agent` appelle `rappels` (`{ "type": "budget" }`, clé de service) ; le passage `h1` (toutes les 5 minutes) le
  fait aussi. Une notification par niveau et par mois (verrou `assistant_alertes`), aux administratrices générales et aux rôles qui règlent
  et lisent le journal. Bandeau en haut de l'outil pour les mêmes personnes (`views/bandeau-credit.mjs`).
- **À 100 %** : l'agent et l'assistant refusent (`plafond_du_mois`, avec la dépense et la date de reprise) ; l'écran le dit dans le fil.
- **Crédit Anthropic épuisé** (HTTP 402 `billing_error`, ou l'ancien 400 « credit balance is too low ») : statut `credit_epuise`, message
  clair, notification une fois par jour.
- **Conversation reliée** : après une carte enregistrée (dossier créé, service ajouté ou modifié), la conversation se relie au dossier si
  elle n'en a pas. La fiche du dossier montre « Conversation avec l'assistant » (les miennes seulement, comme dans l'onglet).
- **Apprentissages** : `agent_apprentissages`, une ligne par écart entre la carte et ce qui est enregistré (pickup, prix de vente, lieu,
  date, libellé d'un service ajouté, phrases changées d'une réponse). Masqués : noms du client, téléphone, e-mail, lien. Écartés : net,
  commission, marge, banque. L'agent en relit dix au plus (quatre par genre), choisies à l'ouverture de la conversation d'après son premier
  message, dans un bloc mis en cache. Les administratrices les voient et les oublient dans « Suivi de l'assistant ».
- **Apprentissages depuis le 22.11.2026 (migration 74)** :
  - la réponse WhatsApp que Nani écrit elle-même (app du téléphone ou envoi depuis Gestion) après une réponse préparée est comparée à
    la proposition par la fonction (`supabase/functions/agent/apprendre-whatsapp.js`) : conversation de client seulement, IA ouverte,
    premier vrai message de Nani dans les deux heures et avant que le client réécrive, phrases changées seulement, masquées. Une
    conversation jamais typée ne garde aucun montant. Classée ensuite partenaire, chauffeur, hôtel, apporteur ou Contact personnel : ses
    lignes sont effacées par la base ;
  - un prix d'offre remplacé à la main dans « Vérifier avant » et une remarque retouchée comptent ;
  - bouton « Pas bien » sous chaque réponse de l'Assistant (raison de 200 caractères, extrait masqué ; sans aucun montant pour une
    réponse à l'équipe), pour qui a « dossiers.ecrire » et « partenaires.lire » ;
  - les montants d'une raison « Pas bien » sont rangés au clic : un prix de vente connu reste, un net connu (avec le droit des nets)
    devient {montant}, un montant connu nulle part fait demander « prix pour le client » ou « prix d'achat (interne) ». Une ligne
    interne garde ses nombres masqués par la base, reste visible dans « Suivi de l'assistant » (badge « interne ») et n'entre jamais
    dans un prompt ;
  - chaque ligne de la fonction est reliée à sa conversation (effacée avec elle, oubliée si la conversation devient partenaire,
    chauffeur, hôtel, apporteur ou Contact personnel) et porte son auteur : la personne qui a envoyé depuis Gestion, « l'équipe »
    pour une réponse depuis l'app ;
  - à la lecture (`supabase/functions/agent/apprentissages.js`), seule la vue `agent_apprentissages_pour_ia` (sans les lignes internes)
    est lue, et toute ligne dont un nombre est égal à un net de l'entreprise est écartée ; la boîte WhatsApp ne relit ni les remarques
    ni les « Pas bien » sur une réponse à l'équipe. Les apprentissages ne vont que dans le prompt, jamais dans l'entraînement d'un
    modèle.
- **Point d'accroche pour les écrans de validation** : `apresValidation(c, { dossierId, enregistre })` dans `views/agent.mjs`, à appeler
  après chaque carte enregistrée.

Mise en production : sauvegarde forcée, migration 54, puis déploiement de `agent`, `assistant` et `rappels` depuis master à jour.

## Vague 2 (29.11.2026) : limites assumées

- **Brouillon partagé (migration 142)** : la plus récente gagne par l'heure du serveur au moment de l'écriture. Un appareil revenu de hors
  connexion avec un texte tapé pendant la coupure l'écrit à son retour, même si un texte plus récent a été tapé ailleurs entre-temps
  (relecture de la PR 372, R372-08) : le dernier enregistré gagne. Les pièces jointes restent sur leur appareil.
- **Pastille (migration 143)** : relue au démarrage, au retour sur l'onglet et sur un signal en direct reçu par l'écran Assistant ; une
  réponse finie sur un autre appareil pendant qu'on est sur un autre écran apparaît au prochain retour sur l'onglet.
- **Démo** : `semerAssistantV2` allume l'Assistant une fois dans les entreprises de la démo, aussi dans une démo déjà enregistrée où il
  avait été éteint (R372-14) ; il se rééteint dans Réglages et ne se rallume plus.
- **Coupure à 135 s** (`AGENT_LIMITE_MUR_MS`) : comptée depuis le début de l'échange, pas de la requête.


## Cartes d'argent (04.12.2026, migration 263)

Noter, corriger ou annuler une commission reçue, un paiement de partenaire ou un paiement de client, et répondre à une question de la comptabilité, en parlant. L'Assistant prépare une carte, la personne valide.

| Étape | Où | Règle |
|---|---|---|
| Préparer | `src/gestion/js/agent-argent.mjs` (outils `compta_noter` et `compta_repondre`, embarqués dans `compta-lecture.js`) | Lit avec la session de la personne, n'écrit rien. Montant de la fiche, ou tapé dans ses quatre derniers messages, jamais dans une autre devise que la fiche. Plusieurs fiches : une question |
| Corriger, annuler par la phrase | `carteVive` (même fichier) | La dernière carte validée qui tient encore la fiche, référence donnée ou non. Après une correction : l'état d'avant la première carte plus le dernier montant dit. Après une annulation : exactement l'état d'avant. Sans carte et avec plusieurs versements possibles : l'écran |
| Calculer | `src/gestion/js/agent-argent-calc.mjs` (`planArgent`) | Un seul calcul pour la fonction et l'écran, avec les fonctions des écrans. Une règle d'argent ne s'écrit jamais ici |
| Valider | `src/gestion/js/views/agent-argent.mjs` | Relit les fiches, compare à ce que la carte montrait, refait le plan, puis un seul appel |
| Écrire | `agent_argent` (migration 263, security invoker) | L'argent et la carte dans la même transaction. Rejouée, elle répond « déjà fait ». Fiche changée : rien n'est écrit |
| Annuler | `agent_cartes.resultat` | Remet la fiche comme avant, une fois, seulement si elle dit encore ce que la carte a écrit. Une réponse ou un mouvement repris depuis par une collègue reste : `banque_rouvrir_parts` compare sous le verrou du mouvement |

« Tout valider » ne prend jamais une carte d'argent. Ce qui reste dans les écrans : classer librement un mouvement, importer un relevé, un remboursement de client, les autres réponses aux questions (annuler une réception, corriger un moyen).

## Annulation groupée, avis de météo, rappels de demain, défaire (06.12.2026, migrations 270 et 271, au-dessus de la 267 de la fiche)

Quatre gestes de la refonte, tous sur le même principe que les cartes d'argent : l'Assistant prépare, la personne valide, rien ne part ni ne s'écrit avant son clic.

| Geste | Outil de la fonction | Carte | Ce qu'elle écrit |
|---|---|---|---|
| « Annule Koh Rok » (un dossier, plusieurs services) | `proposer_annulation` (liste vide : tous les services actifs) | `annulation` : services visés (décochables), lignes de facture retirées ou gardées, reste ou remboursement recalculé, message au client (anglais sans signature chez Secret et Taxi, français signé à l'agence) | Au clic, `agent_annulation` (migration 270) : services, facture, dates du dossier et dossier annulé en UNE transaction (`for update`, versions comparées). Rejouée : « déjà fait ». Une fiche a bougé : rien n'est écrit |
| « Qui part demain ? » | aucun modèle : `raccourciDe` (`agent/raccourcis.js`) reconnaît la phrase dans `index.ts` ; `proposer_rappels` pour les autres formulations | `rappels` : résumé du jour calculé avec les règles du Point du soir, bouton « Envoyer les rappels » qui ouvre `#/soir` | Rien. L'envoi, ses contrôles et ses traces restent dans le Point du soir |
| « Il y a une tempête demain, préviens ceux qui partent en bateau » | `proposer_avis_meteo` | `meteo` : un client par dossier, message « Météo, report ou annulation » de l'entreprise, relu et décochable, ouvert dans WhatsApp au geste | Rien. Aucun message au prestataire. Chez Taxi : « pas de bateau » |
| Défaire | `agent_annulation` sans geste (annulation), `agent_noter_defaire` et `agent_marquer_defait` (migration 271 : modification d'heure ou autre champ, dossier créé) | bouton « Annuler » sous la carte validée | Dans l'heure, tant que le client n'a rien reçu (message ouvert, voucher envoyé, rappel parti) et que personne n'a retouché la fiche. Le retour passe par les écrans habituels |

Le critère « en bateau » vient du catalogue, jamais du libellé : modèle de voucher choisi sur le service (billet, bateau), sinon le mode du trajet (bateau, mixte), sinon la famille et le groupe de la prestation. Un service hors catalogue est compté à part (« à vérifier »), jamais pris.

Fichiers : `agent/groupes.js` (pur, copie `agent-groupes.mjs`), `agent/raccourcis.js` (copie `agent-raccourcis.mjs`), `agent-annulation-calc.mjs`, `agent-rappels-calc.mjs`, `agent-defaire-calc.mjs`, `views/agent-annulation.mjs`, `agent-meteo.mjs`, `agent-rappels.mjs`, `agent-defaire.mjs` (chargés à la demande), `css/assistant.css`. Contrôles : `docs/gestion/verif-annulation-groupee.mjs`, `verif-defaire-cartes.mjs`, `etancheite-fonctions.json`.

Limites assumées : l'annulation d'UN service par `proposer_modification` (champ « annulation ») et l'ajout d'une option ne se défont pas d'un clic (la facture est touchée : passer par la fiche). Le raccourci « qui part demain » ne couvre que demain ; « aujourd'hui » va au modèle.

### Ce que l'Assistant a fait (`#/agent/historique`, 06.12.2026)
Écran des cartes **validées**, de la plus récente à la plus ancienne, par jour, avec « Défaire » tant que c'est permis (dans l'heure et tant que rien n'est parti au client ; une carte d'argent sans limite de temps) et « Ouvrir » vers la discussion. Aucune migration : la source est `agent_cartes` (`statut = 'validee'`, `decide_le`, `decide_par`, `resultat`), lue par `agentHistorique` (store-supabase, store-local), avec la visibilité de la 133 (les miennes, ou l'équipe pour l'administration). Le bouton réutilise le code de chaque carte (annulation : `defaireCarte` de `views/agent-annulation.mjs` ; argent : `defaireArgent` ; modification et dossier : `defaireSimple`) : mêmes confirmations, mêmes refus. En espace unifié (Secret et Taxi), les cartes des deux entreprises sont listées avec le nom de l'entreprise. L'entrée du menu Plus est `window.G_ASSISTANT_HISTORIQUE`, posée par `views/agent.mjs` : elle n'existe qu'**après la première ouverture de l'Assistant** (écran chargé à la demande) ; pour l'avoir dès le premier dessin, la coque doit poser la même ligne dans `app.mjs`. Limite : les 100 dernières cartes par entreprise.

### L'annulation de la carte s'appuie sur celle de la fiche (06.12.2026)
Il n'y a qu'une fonction qui annule des services : `services_annuler` de la migration 267 (PR 487, fiche dossier), avec sa trace `dossier_annulations`, `annulation_defaire`, `annulation_prevenue` et `services_retablir`. La migration 270 n'écrit aucune annulation : `agent_annulation` verrouille la carte, appelle `services_annuler` et note la carte validée dans la même transaction (un refus de la fiche laisse la carte à décider) ; « Défaire » appelle `annulation_defaire` (dans l'heure, tant que le message n'est pas préparé) ; « Préparer le message » appelle aussi `annulation_prevenue`. **Ordre : 263, 267, 270, 271.** La carte ne garde plus aucun contenu de facture (la trace est celle de la fiche, avec ses droits et son effacement). Les dates du dossier (mode excursions) se recalculent après l'écriture, par l'écran, comme pour l'annulation de la fiche. Les services annulés par la carte se rétablissent depuis la fiche (« Rétablir »), leurs lignes de facture reviennent à leur place.
Écarts avec ce que la carte avait avant, à connaître : le motif est obligatoire dans la 267 (la carte envoie celui que l'Assistant a compris, sinon « Annulé depuis l'Assistant ») ; les dates du dossier ne sont plus écrites dans la même transaction ; après « Défaire », le net prévu d'un service ne revient pas tout seul (annulation_defaire remet les services avant les documents : à remettre dans l'autre ordre dans la 267).

## Les décisions d'un service sur la carte (10.12.2026, cas d'un tour à la journée mal créé)

Une carte « dossier » ou « reservation » montre sous chaque service, et laisse changer, quatre choix. Ce qui est affiché est ce qui est écrit : une seule fonction (`decisions-service-calc.mjs`, `valeursService`) sert à la carte, à la fiche « Vérifier avant » et à la création.

| Choix | Valeurs | Défaut montré |
|---|---|---|
| Partenaire | partenaires de l'entreprise du service, ou « Sans partenaire » (droit `partenaires.lire`) | celui de la ligne du catalogue ; le chauffeur réglé chez Taxi |
| Règlement | payé sur place, payé chez nous | la fiche du partenaire (`mode_reglement`) ; toujours « au chauffeur » chez Taxi |
| Voucher | billet, bateau, transfert, activité, location, aucun | celui que l'écran des réservations déduirait ; aucun choix chez Taxi |
| Sens du trajet | aller simple, aller-retour, retour au point de départ | aller simple ; transferts, trajets et courses seulement |

- **Aller-retour** : deux services, un par sens. Choisi sur la carte, le retour apparaît sous l'aller, avec sa date, son heure et son prix (jamais repris de l'aller, sauf tarif de transfert du catalogue ou trajet inverse de la même compagnie). « Retirer le retour » l'enlève.
- **Retour au point de départ** : le programme (imprimé sur le voucher) est obligatoire, la carte ne se valide pas sans lui.
- **Autre partenaire que celui du tarif** : le tarif se détache et le net de l'ancien partenaire n'est pas repris, comme dans la fenêtre de la réservation.
- La fonction « agent » pose ces champs quand la conversation les dit (`reglement`, `modele_voucher`, `sens`, `programme_trajet`, `partenaire`, `decisions-service.js`). Chez Taxi elle ne pose ni règlement, ni voucher, ni partenaire hors catalogue.
- Les choix faits sur une carte restent à l'écran, comme les lieux saisis : un rechargement les efface, la carte enregistrée ne change pas.

## Corriger après validation (10.12.2026, migrations 300 à 302)

Une carte validée par erreur ne se refait pas : l'Assistant la corrige. Aucune écriture sans carte validée.

| Carte | Outil | Ce qu'elle change |
|---|---|---|
| Correction | `proposer_correction` | un service : partenaire, règlement, voucher, sens, pickup, drop-off, heure, adultes, enfants, prix, libellé. Un dossier : notes, date de départ, date de retour. Une fiche : nom, prénom, téléphone, hôtel |
| Rattachement | `proposer_rattachement` | le client d'un dossier |
| Fusion de deux fiches | `proposer_fusion_clients` | la fusion de l'écran Clients (`fusionner_clients`) ; sur la carte, la personne peut échanger la fiche gardée |
| Dossier en double | `proposer_annulation` (existante) | annule ses services, donc le dossier |

- Les trois outils sont proposés à qui a « Créer et modifier les dossiers ». Un montant ou un règlement demande « Voir les finances » ; une facture à modifier, « Modifier les documents » ; une fiche, « Modifier les clients » ; une fusion, le droit de fusionner.
- La base (`agent_correction`, `agent_fusion`) n'écrit que les colonnes des champs nommés par la carte, sur la version vue (`updated_at`), carte prise par la personne. Aucun paiement n'est lu pour être écrit ni supprimé. Un net ou une commission déjà payés bloquent le changement de partenaire ou de règlement, et « Annuler la correction » ensuite. Un autre partenaire ne garde ni le net ni la commission de l'ancien (`agent_nets_partenaire`, comme la fiche).
- La facture suit comme dans la fiche de la réservation (`suitesDocuments`) ; ce qu'elle ne peut pas prendre est dit avant et après l'écriture (`resteApresCorrection`). Un montant qui change se confirme par un bouton qui le nomme ; une facture déjà envoyée est signalée. Jamais « Tout valider ».
- « Annuler la correction » pendant une heure, refusé si la fiche ou la facture a changé depuis. Les valeurs d'avant sont gardées dans `agent_corrections` (aucun droit direct), rendues pendant une heure à qui a les droits sur la donnée, et vidées après 24 heures au message ou à la correction qui suit ; la ligne part avec la carte, la fiche, le dossier ou l'effacement de la personne.
- Fusion : les souvenirs de la fiche en trop sont recopiés sur la fiche gardée (sans la migration, l'écran Clients les efface avec la fiche). Les dossiers de la corbeille restent sur la fiche gardée après un « Annuler ».
- Mise en ligne : migrations 300, 301, 302 puis fonction `agent` puis site. Retours : 302, 301, 300.

## Lire les données et suivre des procédures (10.12.2026, lot C, migration 310)

Demande de Jérémy : l'Assistant n'est plus limité aux outils écrits à la main, sauf pour écrire. Rien ne s'écrit sans une carte validée.

### `lire_donnees` : la lecture générique

| Point | Règle |
|---|---|
| Tables | `clients`, `dossiers`, `reservations`, `partenaires`, `prestations`, `trajets`, `lignes_facture`, `paiements`, `vouchers`. Liste blanche de tables et de colonnes dans `agent/lecture.js` (`TABLES`, `SELECTS`). Jamais de SQL libre |
| WhatsApp | Pas dans `lire_donnees` : les trois outils existants (`chercher_conversations`, `lire_conversation`, `a_faire_whatsapp`) gardent leurs règles (contact personnel, masquage, retrait de l'historique) |
| Demande | filtres `egal`, `contient` (sans accents), `parmi`, `entre`, tri, colonnes, 50 lignes au plus, `suite` pour la page d'après |
| Session | Toujours celle de la personne (`agent/lecture-source.js`) : les règles RLS décident d'abord, dont la portée « mes dossiers » |
| Entreprises | Une entreprise n'en voit jamais une autre ; en espace unifié Secret et Taxi, chaque ligne porte son entreprise et les droits sont ceux de CETTE entreprise |
| Montants | Seulement avec `finances.voir`, y compris les prix de vente (plus strict que `chercher_catalogue`) |
| Nets, commissions, notes libres | `partenaires.lire` + `partenaires.nets` + `finances.voir`. Rendus seulement si l'Assistant les demande par leur nom |
| Noms de partenaires | `partenaires.lire` |
| `vouchers.seul` | Ne lit rien ici |
| Colonne non permise | Ne sort pas, ne filtre pas et ne trie pas : un montant caché ne se devine pas par un filtre |
| Jamais | Coordonnées bancaires, texte de paiement et contrat d'un partenaire : pas dans la liste, jamais lus en base |
| WhatsApp | Discussion liée à WhatsApp, ou conversation lue dans le même échange : nets, commissions et textes libres fermés (comme la Banque) |
| Réponse au client | Les nets lus rejoignent les montants internes (`controlerReponse`), les prix de vente lus deviennent une source permise |
| Volume | La base filtre ce qu'elle peut (références, dates, texte en motif large), 5 000 lignes balayées au plus ; au-delà le résultat dit `tronque` |

### Procédures métier

- Table `agent_procedures` (migration 310), par entreprise : titre (80), « quand l'utiliser » (160, une ligne), texte (2 000), active ou non. 30 actives et 100 au total au plus, titre unique.
- Le prompt ne reçoit que les titres et la ligne « quand » (`blocProcedures`, ajouté par `boucle.js`). Le texte se lit avec `consulter_procedure`.
- `proposer_procedure` n'existe que pour qui a `reglages.ecrire` : carte `procedure`, relue et retouchée, écrite par l'écran avec la session de la personne. Une correction refuse si la procédure a changé depuis la proposition.
- Écran Réglages > Assistant IA > « Procédures de l'assistant » (`#/procedures`) : ajouter, modifier, activer, désactiver, supprimer.
- Refus identiques en base (`procedure_refus`) et dans le code (`procedures-regles.js`) : numéros de compte ou de téléphone, IBAN, mots de passe, nets et commissions chiffrés.
- Une procédure n'est jamais une source de prix ni d'heure et ne permet aucune écriture sans carte.
- Départ : `donnees-procedures-depart.sql`, à coller une fois après la migration. Anglais pour les excursions et le taxi, français pour le sur mesure.

Contrôles : `docs/gestion/verif-procedures.mjs`, `tests/gestion-lecture-procedures.test.js`.

Mise en ligne : migration 310, puis `donnees-procedures-depart.sql`, puis la fonction `agent`, puis l'écran. Sans la migration, la fonction n'offre ni les procédures ni leur bloc ; `lire_donnees` marche sans elle.

Pas fait dans ce lot : `taches`, demandes du site, journal et temps de trajet ne sont pas dans `lire_donnees`. La boîte WhatsApp (préparation automatique des réponses) ne lit ni les données ni les procédures.

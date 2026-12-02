# Mettre Gestion en ligne (`scripts/mettre-en-ligne.mjs`)

Une commande pour un commit exact validé : sauvegarde, migrations en attente dans l'ordre, fonctions changées, gel des migrations, journal, vérification. L'écran vient en dernier, par la fusion. Sans `--jouer` elle ne fait que dire ce qui partirait, sans rien écrire. `--lire` lui fait lire le registre de la base, en lecture seule, pour un plan exact.

## Marche

Depuis un worktree à part, dans un dossier qui dure (`/tmp` s'efface et le gel à commiter avec), sur la tête de la PR. Elle doit contenir `origin/master`, être poussée et avoir une CI verte.

```bash
git worktree add --detach ~/gestion-mise-en-ligne identifiant-du-commit
```

```bash
cd ~/gestion-mise-en-ligne && npm ci && node scripts/mettre-en-ligne.mjs identifiant-du-commit --cible production --lire
```

| Ordre | Étape | Ce qui se tape avant |
|---|---|---|
| 1 | CI du commit, puis lecture du catalogue : la base confirme ce que le plan suppose | `jamais jouee migration-258-….sql` pour une migration sans objet neuf ni preuve écrite |
| 2 | Verrou dans la base, plan relu, sauvegarde `gestion-avant-<date>-<commit>.gsb` à part (production seulement) | `production 1234abcd`, et l'empreinte digitale du propriétaire si l'accord est allumé |
| 3 | Chaque migration avec son inscription au registre, dans la même transaction, puis ses objets neufs cherchés dans la base et son gel | `migration 243`, une fois par migration |
| 4 | Les fonctions changées depuis leur dernier déploiement noté, une par une, depuis le commit et non depuis le dossier | `fonctions 8` |
| 5 | Fonctions actives chez Supabase, aucune en retard au journal, verrou rendu | |
| 6 | À la main : commiter `tests/migrations-appliquees.json`, fusionner avec `[skip netlify]`, publier l'écran (`exploitation.md`, étape 7) | |
| 7 | `--ecran https://adresse-de-gestion` : version servie et menus de la démo en ligne | |

`--jouer` refuse une CI et une entrée sans terminal, et aucune option ne remplace une phrase.

## L'accord du propriétaire (prêt, éteint)

**Aujourd'hui, rien n'empêche une session de se répondre à elle-même** : les phrases évitent une erreur, pas un agent qui pilote un terminal. Une session ne lance `--jouer --cible production` que sur le oui de Jérémy pour ce commit. La commande exige la tête d'une PR ouverte vers master, ou master, avec une CI verte. Elle ne peut pas vérifier que Jérémy l'a relue : GitHub ne laisse pas approuver sa propre PR, et les sessions emploient son compte.

Le choix de Jérémy tient en une ligne de `docs/gestion/mise-en-ligne-reglages.json`, lue sur master :

| `accord_du_proprietaire` | Effet |
|---|---|
| `eteint` (aujourd'hui) | Les phrases à taper seulement |
| `empreinte` | Une fenêtre Touch ID avant chaque passage en production. L'enclave sécurisée du Mac signe le projet, le commit, le contenu et un jeton à usage unique. Il faut alors quelqu'un devant ce Mac |

Avant de l'allumer, une fois par Mac, le propriétaire crée sa clé et ajoute la clé publique affichée à `docs/gestion/accord-mise-en-ligne.pem`, dans une PR qu'il relit et fusionne lui-même. Seules les clés de master comptent.

```bash
node scripts/mettre-en-ligne.mjs identifiant-du-commit --creer-accord
```

Mac ou clé perdus, ou une empreinte ajoutée ou retirée sur le Mac : la clé ne sert plus. Effacer `~/.gestion/accord.cle` s'il reste, recréer une clé sur un Mac avec Touch ID, ajouter sa clé publique. Garder l'ancienne dans le fichier, sinon les anciens passages paraissent non signés.

| Ce que l'empreinte ferme | Ce qui reste contournable, même allumée |
|---|---|
| Une session qui se répond à elle-même, un fichier ou un jeton recopié | La CLI Supabase de ce Mac écrit en production sans cette commande, et `deployer-gestion.sh` y déploie les fonctions sans accord ni verrou. Seul remède : que ce Mac n'ait plus d'accès en écriture permanent |
| Un accord vrai réutilisé pour un autre passage ou un autre commit | Une copie modifiée de la commande. Son passage est sans signature valable et `--lire` l'affiche |
| Une empreinte ajoutée au Mac après coup, le mot de passe de session | Une PR fusionnée qui éteint le réglage ou apporte une clé, ou une copie locale mise à la place de `origin`. La branche `master` n'est pas protégée : une session qui peut fusionner peut aussi l'éteindre |

## Première fois sur une base

1. Jouer la migration 257, qui pose le registre et le verrou : Supabase, SQL Editor, coller `docs/gestion/migration-257-mise-en-ligne.sql` du commit, **Run**. Sans elle la commande refuse et le redit. Elle ne dépend d'aucune autre et se rejoue sans effet. La commande l'inscrit ensuite elle-même.
2. Lire le plan avec `--lire`. Le gel du dépôt et le journal ont pu prendre du retard : dire ce qui est déjà passé, avec le commit dont le fichier a vraiment été joué. Les numéros et les commits ci-dessous sont un exemple, à remplacer par ceux que le plan affiche.

```bash
node scripts/mettre-en-ligne.mjs identifiant-du-commit --cible production --deja-jouee 230,231@1234abcd,240-242@5678abcd --trous 218-229,232,235-239 --sans-preproduction "pas encore de préproduction" --amorcer --jouer
```

3. **La base est lue pour chaque migration gelée par le dépôt**, une seule fois. Un objet absent arrête tout. Celles qui n'ont créé aucun objet à elles se lisent par leur **preuve écrite** (tableau plus bas). Restent la 158, la 190 et la 214, qui n'ont repris que des données : chacune demande sa phrase avec son fichier, par exemple `passee migration-158-reprise-consignes.sql`. La vérifier avant de taper : jamais jouée, elle serait tenue pour passée. Le registre garde l'empreinte du fichier, la personne et l'instant, avec l'origine « affirmee ». Une base qui a reçu toutes les migrations du dépôt passe ce contrôle, la CI le rejoue. Sur la vraie production, un objet retiré à la main depuis se dit par `--retires-depuis 44`, après vérification.

Le schéma `mise_en_ligne` est hors de `public` : l'API ne l'expose pas et aucun rôle de l'outil n'y a de droit (`verif-mise-en-ligne.mjs`). Aucune sauvegarde ne l'emporte, exprès : une restauration échouerait si la base recréée n'avait pas la 257. **Après une restauration**, jouer la 257 puis `--lire`. La commande voit le registre vide, **refuse de partir sans `--amorcer`** et marque celles des migrations en attente qui sont déjà dans la base. Elles se déclarent par `--deja-jouee`, les gelées sont cherchées dans la base une par une. Ce qui est perdu : l'historique des passages et les annulations, à redire par `--annulee`.

Une migration qui ne fait que remplacer une fonction ou élargir une contrainte ne laisse aucun objet neuf. `docs/gestion/preuves-migrations.json` dit le texte qu'elle seule laisse en base. La CI vérifie sur Postgres que cette preuve est fausse avant la migration, vraie après et encore vraie à la dernière.

| Migrations sans objet à elles | Nombre | Comment la base répond |
|---|---|---|
| Gelées, avec preuve écrite | 19 | Le texte d'une fonction, d'une contrainte, d'une politique, d'un commentaire, un réglage de dossier de fichiers ou une publication |
| En attente, avec preuve écrite (240 et 241) | 2 | De même |
| Gelées, reprise de données seule (158, 190, 214) | 3 | Elle ne peut pas : une phrase chacune |
| Futures, jouées par la commande | | Leur ligne au registre, écrite dans la même transaction. Un test refuse une migration muette absente du fichier des preuves |

| Table | Contenu |
|---|---|
| `registre` | Une ligne par migration jouée ou déclarée : empreinte du fichier, commit, qui, quand, annulée ou non |
| `passages` | Une ligne par lancement : commit, qui, sauvegarde, accord signé, début et fin |
| `verrou` | Une ligne au plus : la mise en ligne en cours. Une seconde session ou un autre Mac s'arrête en disant qui l'a et depuis quand |

**Une seule source : le registre de la base.** Le gel du dépôt en est la copie, il ne fait jamais passer une migration pour jouée.

| Écart entre les deux | Ce que fait la commande |
|---|---|
| Au registre, pas au gel | Elle complète le gel |
| Au gel de master, pas au registre | Elle s'arrête |
| Au gel du commit seulement | Elle cherche la migration dans la base avant de l'accepter |
| Registre vide | Elle refuse la production. Avec `--amorcer`, elle cherche chaque migration gelée dans la base avant de l'inscrire |
| Empreintes différentes | Elle s'arrête |

 `tests/migrations-appliquees.json` en est la copie pour la CI. `--cible production --geler` montre ce qui changerait, `--geler --jouer` la refait entièrement depuis la base, en lecture seule, même quand celle de master est en conflit. Ne rien recopier à la main.

## Ce qui arrête, et la suite

| Arrêt | Suite |
|---|---|
| Migration gelée ou au registre, puis modifiée | Écrire une nouvelle migration. Aucune option ne passe outre |
| Numéro absent du commit | `--trous 218-229,232` si une autre PR le réserve |
| Migration plus petite que la dernière jouée | Vérifier qu'elle ne défait rien, puis `--en-retard 236` |
| Migration passée à la main | `--deja-jouee 230,231@1234abcd` : le fichier de ce commit doit être celui d'aujourd'hui et la base doit porter ses objets. S'il a changé depuis, remettre le fichier joué et écrire la différence dans une nouvelle migration |
| Gelée par master, absente du registre | Passée à la main : `--deja-jouee`. Gelée à tort, jamais jouée : `--rejouer 243` |
| Objets d'une migration en partie présents | À éclaircir dans la base avant tout |
| Coupure, erreur de transport, délai dépassé pendant une migration | Rien à constater : la base dit si elle est passée. Si elle tourne encore, le verrou reste et il faut attendre. Si la commande ne peut pas le savoir, elle le dit : relancer est sans danger, le registre refuse un second passage |
| Coupure ailleurs | Relancer la même commande, elle reprend au premier geste manquant. Une sauvegarde neuve s'ajoute à chaque lancement, celle du premier reste et la commande la rappelle |
| Arrêt brutal (Mac éteint, processus tué) | Sur le même Mac, relancer : le verrou du poste (`~/.gestion/mise-en-ligne-production.verrou`) et celui de la base se reprennent seuls. Depuis un autre Mac, ou si la commande n'a pas le droit de voir les requêtes en cours, `--liberer-verrou` puis avec `--jouer`, après vérification dans Supabase |
| `migrations-appliquees.json` illisible ou en conflit | `--geler --jouer`, puis commiter |
| Retour joué à la main | `--annulee 243 --jouer` : la base confirme que les objets ont disparu. La migration est ensuite **ignorée**. Si son fichier était faux, la correction est une nouvelle migration. Pour la rejouer telle quelle : `--rejouer 243` |
| Registre vide (première fois ou base restaurée) | `--lire`, déclarer ce qui est déjà passé, puis `--amorcer` |
| Migration 257 absente | La jouer comme ci-dessus |
| Pas passé par la préproduction | `--cible preproduction` d'abord, ou `--sans-preproduction "motif"`, noté au journal. Le reste ne change pas |
| Ligne hors format dans `~/.gestion/deploiements.tsv` | La corriger à la main : rien n'est lu ni ajouté tant qu'elle est là |

Limites : une migration qui ne reprend que des données ne laisse rien à lire, seule la personne peut dire si elle est passée à la main avant le registre. Le journal des fonctions est celui de ce Mac. Les sauvegardes `gestion-avant-…` ne s'effacent pas seules. Les tâches pg_cron, les secrets et le retour en arrière restent à la main.

## À essayer sur un projet de test avant le premier usage réel

Rien de cette liste n'a été essayé contre un vrai projet Supabase. Les essais passent sur un Postgres en mémoire et une fausse CLI.

1. Une écriture de plusieurs instructions qui échoue au milieu : tout est-il annulé ?
2. La forme des réponses de `supabase db query` en lecture seule, pour chaque lecture de la commande (registre, verrou, passages, catalogue, requêtes en cours).
3. Une écriture avec `begin … commit` : code de sortie, forme de l'erreur, délai maximal de cinq minutes.
4. Les requêtes en cours : le compte de la CLI les voit-il, et le texte coupé à 1 024 octets garde-t-il le jeton ?
5. `--monter` sur un projet vide, puis `--amorcer` sur une base déjà à jour.
6. Une vraie sauvegarde `--avant` depuis ce Mac, sa vérification, puis une restauration.
7. La liste et le déploiement des fonctions : forme de la réponse et statut `ACTIVE`.
8. Un jeton d'accès limité à la lecture, puis à l'écriture, de la base.
9. Le schéma `mise_en_ligne` absent des schémas exposés par l'API.

## Préproduction : ce qu'il faut (rien n'est créé)

1. Un second projet Supabase dans la même organisation, même région et même version de Postgres.
2. Coût avec l'offre Pro : environ 10 $ par mois pour un projet Micro de plus ([tarifs](https://supabase.com/docs/guides/platform/manage-your-usage/compute), lus le 02.12.2026).
3. L'offre gratuite suffirait en taille (500 Mo), mais elle demande une organisation à part et met le projet en pause après une semaine sans activité.
4. Base : `--cible preproduction --monter --jouer` sur le projet vide. La commande joue `schema.sql`, la 257 puis toutes les migrations, une phrase de départ pour celles que master a gelées, une par migration nouvelle. Essayé sur Postgres en mémoire à chaque CI, avec toutes les vraies migrations.
5. Données fictives seulement : celles de la démo, une organisation et trois comptes d'essai. Jamais une copie de la production.
6. Secrets propres : une clé d'IA plafonnée, des valeurs d'essai pour WhatsApp et les notifications. Aucun secret de la production.
7. Aucune tâche pg_cron au départ : rien ne s'envoie tout seul.
8. Écran : une copie locale branchée sur ce projet, comme `exploitation.md` le décrit pour Gestion-Test. Aucune minute Netlify.
9. Sur ce Mac : `GESTION_PREPRODUCTION` porte l'identifiant du projet. La commande refuse celui de la production.
10. Décision à prendre par Jérémy : ce projet payant, ou Gestion-Test local, gratuit mais sans le vrai réseau de Supabase et que cette commande ne vise pas.

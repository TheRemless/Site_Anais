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
| 1 | CI du commit, puis lecture du catalogue : la base confirme ce que le plan suppose | `jamais jouee 241` pour une migration qui ne crée aucun objet neuf |
| 2 | Verrou dans la base, plan relu, sauvegarde `gestion-avant-<date>-<commit>.gsb` à part (production seulement) | `production 1234abcd`, puis l'empreinte digitale du propriétaire |
| 3 | Chaque migration avec son inscription au registre, dans la même transaction, puis ses objets neufs cherchés dans la base et son gel | `migration 243`, une fois par migration |
| 4 | Les fonctions changées depuis leur dernier déploiement noté, une par une, depuis le commit et non depuis le dossier | `fonctions 8` |
| 5 | Fonctions actives chez Supabase, aucune en retard au journal, verrou rendu | |
| 6 | À la main : commiter `tests/migrations-appliquees.json`, fusionner avec `[skip netlify]`, publier l'écran (`exploitation.md`, étape 7) | |
| 7 | `--ecran https://adresse-de-gestion` : version servie et menus de la démo en ligne | |

`--jouer` refuse une CI et une entrée sans terminal, et aucune option ne remplace une phrase.

## L'accord du propriétaire

Les phrases évitent une erreur. Elles n'arrêtent pas un agent, qui peut piloter un terminal, lire un fichier et interroger la base. En production, la commande demande donc une signature que seule l'empreinte digitale du propriétaire débloque, dans l'enclave sécurisée du Mac (`scripts/accord-mise-en-ligne.swift`). Elle porte sur le projet, le commit, le contenu du passage et un jeton à usage unique, et reste dans la base avec le passage.

Une fois par Mac, par le propriétaire lui-même :

```bash
node scripts/mettre-en-ligne.mjs identifiant-du-commit --creer-accord
```

Il ajoute la clé publique affichée à `docs/gestion/accord-mise-en-ligne.pem`, dans une PR qu'il relit et fusionne. Seules les clés de **master** comptent : une PR ne peut pas apporter la sienne. Sans clé sur master, `--jouer --cible production` refuse.

| Ce que l'accord ferme | Ce qui reste contournable |
|---|---|
| Une session qui se répond à elle-même, un pseudo-terminal, un fichier ou un jeton recopié | Une session qui n'emploie pas la commande : la CLI Supabase de ce Mac écrit en production sans elle. Seul remède : que ce Mac n'ait plus d'accès en écriture permanent |
| Un accord vrai réutilisé pour un autre passage ou un autre commit | Une copie modifiée de la commande. Son passage est alors sans signature valable, et `--lire` l'affiche en tête |
| Une empreinte ajoutée au Mac après coup, ou le mot de passe de session | Une session qui ferait fusionner sa propre clé sur master : la relecture de cette seule ligne protège tout le reste |

## Première fois

Le gel du dépôt et le journal ont pris du retard sur la production. Lire d'abord le plan, puis dire ce qui est déjà passé. Les numéros ci-dessous sont un exemple, à remplacer par ceux que le plan affiche :

```bash
node scripts/mettre-en-ligne.mjs identifiant-du-commit --cible production --deja-jouee 230,231,233,234 --trous 218-229,232,235-239 --sans-preproduction "pas encore de préproduction" --jouer
```

Elle crée dans la base un schéma `mise_en_ligne`, hors de `public` : l'outil et l'API ne le voient pas, la sauvegarde quotidienne ne le copie pas.

| Table | Contenu |
|---|---|
| `registre` | Une ligne par migration jouée ou déclarée : empreinte du fichier, commit, qui, quand, annulée ou non |
| `passages` | Une ligne par lancement : commit, qui, sauvegarde, accord signé, début et fin |
| `verrou` | Une ligne au plus : la mise en ligne en cours. Une seconde session ou un autre Mac s'arrête en disant qui l'a et depuis quand |

**Le registre de la base fait foi.** Au premier passage il reçoit aussi les migrations déjà gelées par master. `tests/migrations-appliquees.json` n'en est que la copie pour la CI : `--cible production --geler` la refait depuis la base, en lecture seule. Après un conflit de fusion, ne rien recopier à la main.

## Ce qui arrête, et la suite

| Arrêt | Suite |
|---|---|
| Migration gelée ou au registre, puis modifiée | Écrire une nouvelle migration. Aucune option ne passe outre |
| Numéro absent du commit | `--trous 218-229,232` si une autre PR le réserve |
| Migration plus petite que la dernière jouée | Vérifier qu'elle ne défait rien, puis `--en-retard 236` |
| Migration passée à la main | `--deja-jouee 230,231` : la base le confirme, puis elle est au registre et gelée |
| Objets d'une migration en partie présents | À éclaircir dans la base avant tout |
| Coupure, erreur de transport, délai dépassé pendant une migration | Rien à constater : la base dit si elle est passée. Si elle tourne encore, attendre. Relancer la même commande |
| Coupure ailleurs | Relancer la même commande, elle reprend au premier geste manquant et garde la sauvegarde du premier lancement, relue, pendant 24 heures. Au-delà, ou si elle est illisible, une autre s'ajoute sans la remplacer |
| Arrêt brutal (Mac éteint, processus tué) | Sur le même Mac, relancer : les verrous du poste et de la base se reprennent seuls. Depuis un autre, `--liberer-verrou`, puis avec `--jouer` et l'accord. Refusé si sa migration tourne encore |
| `migrations-appliquees.json` illisible ou en conflit | `--geler`, puis commiter |
| Retour joué à la main | `--annulee 243 --jouer` : la base confirme que les objets ont disparu. La migration repasse telle quelle à la prochaine mise en ligne. Si le fichier était faux, il reste gelé et la correction est une nouvelle migration |
| Pas passé par la préproduction | `--cible preproduction` d'abord, ou `--sans-preproduction "motif"`, noté au journal. Le reste ne change pas |
| Ligne hors format dans `~/.gestion/deploiements.tsv` | La corriger à la main : rien n'est lu ni ajouté tant qu'elle est là |

Limites : une migration qui ne fait que remplacer des fonctions existantes ne laisse aucun objet neuf, seule la personne peut dire si elle était déjà passée à la main avant le registre. Le journal des fonctions est celui de ce Mac. Les sauvegardes `gestion-avant-…` ne s'effacent pas seules. Les tâches pg_cron, les secrets et le retour en arrière restent à la main.

## Préproduction : ce qu'il faut (rien n'est créé)

1. Un second projet Supabase dans la même organisation, même région et même version de Postgres.
2. Coût avec l'offre Pro : environ 10 $ par mois pour un projet Micro de plus ([tarifs](https://supabase.com/docs/guides/platform/manage-your-usage/compute), lus le 02.12.2026).
3. L'offre gratuite suffirait en taille (500 Mo), mais elle demande une organisation à part et met le projet en pause après une semaine sans activité.
4. Base : `schema.sql` à la main, puis les migrations à partir de la 17 par cette commande avec `--cible preproduction`.
5. Données fictives seulement : celles de la démo, une organisation et trois comptes d'essai. Jamais une copie de la production.
6. Secrets propres : une clé d'IA plafonnée, des valeurs d'essai pour WhatsApp et les notifications. Aucun secret de la production.
7. Aucune tâche pg_cron au départ : rien ne s'envoie tout seul.
8. Écran : une copie locale branchée sur ce projet, comme `exploitation.md` le décrit pour Gestion-Test. Aucune minute Netlify.
9. Sur ce Mac : `GESTION_PREPRODUCTION` porte l'identifiant du projet. La commande refuse celui de la production.
10. Décision à prendre par Jérémy : ce projet payant, ou Gestion-Test local, gratuit mais sans le vrai réseau de Supabase et que cette commande ne vise pas.

# Mettre Gestion en ligne (`scripts/mettre-en-ligne.mjs`)

Une commande pour un commit exact validé : sauvegarde, migrations en attente dans l'ordre, fonctions changées, gel des migrations, journaux, vérification. L'écran vient en dernier, par la fusion. Sans `--jouer` elle ne fait que dire ce qui partirait : aucun réseau, rien d'écrit.

## Marche

Depuis un worktree à part, sur la tête validée de la PR (elle doit contenir `origin/master`) :

```bash
git worktree add --detach /tmp/gestion-mise-en-ligne identifiant-du-commit
```

```bash
cd /tmp/gestion-mise-en-ligne && npm ci && node scripts/mettre-en-ligne.mjs identifiant-du-commit --cible production
```

| Ordre | Étape | Ce qui se tape avant |
|---|---|---|
| 1 | Lecture du catalogue, lecture seule : la base confirme ce que le plan suppose | |
| 2 | Sauvegarde fraîche (production seulement). Un échec arrête tout | `production 1234abcd` |
| 3 | Chaque migration, puis ses tables, colonnes et fonctions neuves cherchées dans la base, puis son gel | `migration 243`, une fois par migration |
| 4 | Les fonctions changées depuis leur dernier déploiement noté, une par une | `fonctions 8` |
| 5 | Fonctions actives chez Supabase, aucune en retard au journal | |
| 6 | À la main : commiter `tests/migrations-appliquees.json`, fusionner avec `[skip netlify]`, publier l'écran | |
| 7 | `--ecran https://adresse-de-gestion` : version servie et menus de la démo en ligne | |

Aucune option ne remplace une confirmation. `--jouer` refuse une CI et une entrée sans terminal : un agent passe par un onglet Terminal, où Jérémy voit et peut taper.

## Ce qui arrête, et le choix à dire

| Arrêt | Suite |
|---|---|
| Migration gelée ou déjà jouée, puis modifiée | Écrire une nouvelle migration. Aucune option ne passe outre |
| Numéro absent du commit | `--trous 218-229,232` si une autre PR le réserve |
| Migration plus petite que la dernière jouée | Vérifier qu'elle ne défait rien, puis `--en-retard 236` |
| Migration passée à la main, pas encore gelée | `--deja-jouee 230,231` : la base le confirme, puis elle est notée et gelée |
| Coupure pendant une migration | Regarder la base, puis `--constater 243=jouee --jouer` ou `--constater 243=absente --jouer` |
| Coupure ailleurs | Relancer la même commande : elle reprend au premier geste manquant |
| Pas passé par la préproduction | `--cible preproduction` d'abord, ou `--sans-preproduction "motif"`, noté au journal |
| Ligne hors format dans un journal | La corriger à la main : rien n'est lu ni ajouté tant qu'elle est là |

Journaux, dans `~/.gestion` : `deploiements.tsv`, partagé avec `deployer-gestion.sh`, et `migrations.tsv`. La préproduction a les siens, en `-preproduction.tsv`.

Limites : une migration qui ne fait que remplacer des fonctions existantes ne laisse aucun objet neuf, la base ne peut alors pas prouver son passage. Les tâches pg_cron et les secrets restent à la main. Le retour en arrière aussi, par le fichier `retour-`.

## Préproduction : ce qu'il faut (rien n'est créé)

1. Un second projet Supabase dans la même organisation, même région et même version de Postgres.
2. Coût avec l'offre Pro : environ 10 $ par mois pour un projet Micro de plus ([tarifs](https://supabase.com/docs/guides/platform/manage-your-usage/compute), lus le 02.12.2026).
3. L'offre gratuite suffirait en taille (500 Mo), mais un projet s'y met en pause après une semaine sans activité.
4. Base : `schema.sql` à la main, puis les migrations à partir de la 17 par cette commande avec `--cible preproduction`.
5. Données fictives seulement : celles de la démo, une organisation et trois comptes d'essai. Jamais une copie de la production.
6. Secrets propres : une clé d'IA plafonnée, des valeurs d'essai pour WhatsApp et les notifications. Aucun secret de la production.
7. Aucune tâche pg_cron au départ : rien ne s'envoie tout seul.
8. Écran : une copie locale branchée sur ce projet, comme `exploitation.md` le décrit pour Gestion-Test. Aucune minute Netlify.
9. Sur ce Mac : `GESTION_PREPRODUCTION` porte l'identifiant du projet. La commande refuse celui de la production.
10. Décision à prendre par Jérémy : ce projet payant, ou Gestion-Test local, gratuit mais sans le vrai réseau de Supabase et que cette commande ne vise pas.

# Sauvegarde automatique de la base de Gestion (gratuite)

La base Supabase n'a aucune sauvegarde du fournisseur (pas de plan payant). Ce dossier la remplace : une tâche `launchd` sur le Mac de Jérémy exporte chaque jour la base en lecture seule, chiffre le fichier et le range hors du dépôt.

## Ce qui se passe
- **Quand** : toutes les heures et à l'ouverture de session. Le script ne fait quelque chose que si la sauvegarde du jour manque : un Mac éteint ou en veille rattrape dès qu'il se rallume.
- **Comment** : `supabase db query --remote=<projet> --read-only` (transaction en lecture seule, aucune écriture, aucune confirmation demandée). Pas de Docker, pas de `pg_dump`, pas de mot de passe de base.
- **Contenu** (voir aussi « Fichiers joints ») : toutes les tables de `public` sauf le journal d'usage (`usage_evenements`, `usage_taches`, `usage_assistant`, `usage_paquets`, `usage_pauses` : jamais sauvegardé, la personne peut l'effacer à tout moment), les comptes (`auth.users`, `auth.identities`, mots de passe hachés compris), la liste des dossiers de fichiers, et une photo du schéma (fonctions, politiques, déclencheurs). **Les fichiers joints eux-mêmes ne sont pas dans la base** : il y en a 0 aujourd'hui, le journal le signale s'il y en a.
- **Chiffrement** : AES-256-GCM (un fichier modifié est refusé), clé dérivée par scrypt d'une phrase stockée dans le trousseau macOS (service « Sauvegardes Gestion »), jamais dans un fichier du dépôt.
- **Où** : `~/Documents/Sauvegardes Gestion/gestion-AAAA-MM-JJ.gsb` (droits 600) et `journal.log`. Une copie dans iCloud Drive si le dossier existe, et dans chaque dossier listé dans `~/Library/Application Support/Sauvegardes Gestion/copies.txt` (un chemin par ligne : clé USB, autre disque).
- **Rotation** : 30 sauvegardes quotidiennes et 12 mensuelles (la plus ancienne de chaque mois).
- **Alerte** : notification macOS si la sauvegarde du jour échoue (une par jour au plus), ou si la dernière a plus de 2 jours. Chaque exécution laisse une ligne dans `journal.log`.

## Installer
```bash
bash docs/gestion/sauvegarde/installer.sh
```
Crée la phrase de chiffrement dans le trousseau si elle manque. **À faire une fois : copier cette phrase dans un gestionnaire de mots de passe** (`security find-generic-password -s "Sauvegardes Gestion" -a gestion -w`). Sans elle, les sauvegardes sont illisibles si le Mac est perdu.

## Vérifier un fichier
```bash
node ~/Library/Application\ Support/Sauvegardes\ Gestion/bin/restaurer.mjs ~/Documents/Sauvegardes\ Gestion/gestion-2026-11-12.gsb
```
Déchiffre, vérifie le manifeste (nombre de lignes et empreinte de chaque table) et liste le contenu.

## Restaurer après un sinistre
Pour rendre ses données à un seul client ou le remettre sans toucher aux autres : [organisation.md](organisation.md). Pour essayer une restauration sans projet en ligne, [base-recette.sh](base-recette.sh) crée une base locale jetable au schéma de ce dépôt.

1. Créer un nouveau projet Supabase (ou une base Supabase vide).
2. Réunir le fichier, la phrase et la connexion, sur un poste avec Node 20 ou plus, git et `psql` 17. Aucun mot de passe ne s'écrit sur une ligne de commande (historique du terminal, liste des processus).

   | Quoi | Où le prendre |
   |---|---|
   | `gestion-AAAA-MM-JJ.gsb` | La sauvegarde de nuit la plus récente (hors de ce dépôt). Plus anciennes : `~/Documents/Sauvegardes Gestion/` sur le Mac et les dossiers de `copies.txt`. Le garder hors du dépôt |
   | Phrase de chiffrement | Gestionnaire de mots de passe (« Sauvegardes Gestion »). Sur le Mac d'origine, elle est lue seule dans le trousseau |
   | Connexion à la base à remplir | Tableau de bord du nouveau projet, bouton **Connect** : hôte, port et utilisateur, sans le mot de passe |

   ```bash
   read -rs "GESTION_SAUVEGARDE_PHRASE?Phrase de chiffrement : " && export GESTION_SAUVEGARDE_PHRASE && echo
   ```
   ```bash
   read -rs "PGPASSWORD?Mot de passe de la base : " && export PGPASSWORD && echo
   ```
   ```bash
   BASE="host=HOTE port=5432 dbname=postgres user=UTILISATEUR sslmode=require"
   ```
3. Générer le script de données, depuis la racine d'un clone à jour de ce dépôt : `node docs/gestion/sauvegarde/restaurer.mjs <fichier.gsb> --sql ~/restauration.sql`. Le script contient toute la base en clair et ce dépôt est public : `restaurer.mjs` refuse de l'écrire dans un dépôt git ou par-dessus un fichier existant. La copie installée sur le Mac n'est à jour qu'après un nouveau `installer.sh`.
4. Recréer le schéma **tel qu'il était à la date de la sauvegarde**, avec le rôle `postgres`. La date et l'heure sont affichées à l'étape 3 (« Sauvegarde du … ») : les mettre à la place de `AAAA-MM-JJTHH:MM:SSZ`.
   ```bash
   git fetch origin && git worktree add --detach ~/schema-sauvegarde "$(git rev-list -1 --first-parent --before='AAAA-MM-JJTHH:MM:SSZ' origin/master)"
   ```
   Passer ensuite `schema.sql` et les migrations à partir de la 17 (la table des rappels sur téléphone n'est pas dans `schema.sql`), dans l'ordre numérique. Les fichiers `retour-*.sql` ne se lancent pas.
   ```bash
   ( cd ~/schema-sauvegarde/docs/gestion && for f in schema.sql $(ls migration-*.sql | awk -F- '$2>=17' | sort -t- -k2 -n); do psql -X -q -v ON_ERROR_STOP=1 "$BASE" -f "$f" || { echo "ARRÊT sur $f"; break; }; done )
   ```
5. Exécuter `restauration.sql` sur la nouvelle base avec `psql` (rôle `postgres`) :
   ```bash
   psql -X -v ON_ERROR_STOP=1 "$BASE" -f ~/restauration.sql
   ```
   **Il vide les tables de la sauvegarde avant de les recharger**, ainsi que les tables qui en dépendent et qui ne sont pas sauvegardées : sessions, jetons (rafraîchissement, usage unique), **facteurs de double authentification et codes de secours, clés d'accès**, consentements OAuth, liens SCIM, envois de fichiers en cours et cycle de vie des dossiers de fichiers. Le journal d'audit de l'authentification n'est pas sauvegardé non plus. Chaque personne doit se reconnecter et réenregistrer sa double authentification : **à revoir avant de l'imposer**. Il refuse une base qui a déjà des comptes ou des organisations. Pour la remplacer quand même (restauration à refaire, premier compte créé à la main), ajouter `-v ecraser=oui` à la commande, après avoir vérifié deux fois l'adresse. Il coupe les déclencheurs pendant le chargement et remet les séquences. Tout se fait en une transaction : à la moindre erreur, rien n'est écrit et `psql` rend un code d'échec. **La restauration n'a réussi que si la dernière ligne dit « Restauration terminée ».** `supabase db query -f` ne convient pas (une seule instruction à la fois avec `--db-url`).
6. Une fois les migrations postérieures passées (plus bas), faire toute la liste « Remettre en marche ».

| Message de la restauration | Cause et geste |
|---|---|
| `Le schéma de la base est plus récent que la sauvegarde` | Des migrations postérieures sont passées sur la base vide : leurs reprises de données seraient écrasées. Recommencer sur une base vide avec le commit de la date. Si une migration fusionnée avant cette date n'était pas encore passée en production, la retirer. `-v schema_different=oui` seulement après avoir compris chaque ajout nommé |
| `colonne(s) de la sauvegarde absente(s) de la table …` | Le schéma recréé est plus ancien que la sauvegarde (migration passée en production avant sa fusion) : passer la migration qui manque |
| `relation … does not exist` | Même cause, pour une table entière |
| `Cette base contient déjà des comptes ou des organisations` | Mauvaise adresse, ou restauration à refaire (`-v ecraser=oui`) |
| `… ligne(s) après chargement au lieu de …` | Chargement incomplet, rien n'est écrit : garder le message entier et ne pas forcer |

La comparaison porte sur les tables, les colonnes et les fonctions de `public`. Une migration qui ne fait que modifier des données ne se voit pas : seul le commit de la date l'écarte. La base ne tient pas la liste des migrations passées, le fichier de sauvegarde non plus.

Les colonnes calculées (`auth.users.confirmed_at`, `auth.identities.email`, `storage.objects.path_tokens`) sont refaites par la base. Une colonne que Supabase a ajoutée à `auth` ou `storage` depuis la sauvegarde prend sa valeur par défaut.

**Ensuite seulement**, une fois « Restauration terminée » affiché, passer les migrations postérieures, dans l'ordre numérique, depuis le dépôt à jour :

```bash
git diff --name-only --diff-filter=A "$(git -C ~/schema-sauvegarde rev-parse HEAD)" origin/master -- 'docs/gestion/migration-*.sql' | sort -t- -k2 -n
```

## Remettre en marche ce que la sauvegarde ne contient pas

Le fichier ne contient que des lignes. Ni les migrations ni la restauration ne posent ce qui suit.

- [ ] **Extensions** : `create extension if not exists pg_cron; create extension if not exists pg_net;`
- [ ] **Fonctions** : poser les secrets depuis un fichier hors du dépôt (`supabase secrets set --env-file ~/secrets-gestion.env --remote=PROJET`, puis supprimer le fichier). Leurs noms : `git grep -ho 'Deno.env.get("[A-Z_0-9]*")' supabase/functions | sort -u` (les `SUPABASE_…` sont fournis par Supabase). Valeurs dans le gestionnaire de mots de passe ou à régénérer chez chaque fournisseur. Une paire VAPID neuve oblige chaque appareil à réactiver ses notifications.
- [ ] **Déployer les fonctions**, depuis un worktree propre sur `origin/master` : `GESTION_PROJET=PROJET scripts/deployer-gestion.sh --tout` (voir `../deployer-gestion.md`).
- [ ] **Tâches pg_cron** (SQL Editor, `PROJET` et `RAPPELS_SECRET` remplacés, la requête effacée de l'historique ensuite), puis `../cron-whatsapp-reprise.sql`, qui se copie du job `rappels-h1`. Le gabarit [cron-rappels-h1.sql](../cron-rappels-h1.sql) pose le premier job avec des contrôles et donne les suivants ; à défaut :
  ```sql
  select cron.schedule('rappels-h1', '*/5 * * * *', $$select net.http_post(url := 'https://PROJET.supabase.co/functions/v1/rappels', headers := '{"Content-Type": "application/json", "Authorization": "Bearer RAPPELS_SECRET"}'::jsonb, body := '{"type":"h1"}'::jsonb, timeout_milliseconds := 30000)$$);
  select cron.schedule('rappels-auto', '0 * * * *', $$select net.http_post(url := 'https://PROJET.supabase.co/functions/v1/rappels', headers := '{"Content-Type": "application/json", "Authorization": "Bearer RAPPELS_SECRET"}'::jsonb, body := '{"type":"auto"}'::jsonb, timeout_milliseconds := 30000)$$);
  ```
  Le corps s'écrit sans espace : d'autres fichiers le remplacent tel quel. Puis `ameliorations-suivi` (`../ameliorations.md`) si les améliorations sont utilisées.
- [ ] **Secrets Vault** : à recréer s'il y en avait (aucune migration jusqu'à la 134 n'en pose).
- [ ] **Authentification** (tableau de bord) : inscriptions fermées, **Site URL** et **Redirect URLs** (`../mise-en-route.md`), envoi d'e-mails (SMTP).
- [ ] **Adresse et clé publique du nouveau projet** : `git grep -l ANCIEN_PROJET` donne les fichiers (dont `src/gestion/js/config.mjs`, la politique de sécurité de `netlify.toml`, `src/js/carnet-booking.js`, `scripts/deployer-gestion.sh`), puis publier.
- [ ] **Fournisseurs** qui appellent le projet (webhook WhatsApp, Turnstile) : nouvelle adresse.
- [ ] **Fichiers joints** : voir la section suivante.
- [ ] **Sauvegarde de nuit** : redonner un mot de passe au rôle, recréé sans (`psql "$BASE"` puis `\password sauvegarde_gestion`), mettre à jour les secrets de l'outil de sauvegarde et l'adresse du projet écrite dans son code, lancer une sauvegarde à la main et vérifier qu'elle réussit. Sans cela, la nouvelle base n'est pas sauvegardée.
- [ ] **Chaque personne se reconnecte.**

## Fichiers joints : à renvoyer à la main

**Les fichiers eux-mêmes ne sont pas sauvegardés** (ni par cet outil, ni par Supabase). Leurs fiches (`storage.objects`) sont restaurées : sur une base neuve chaque pièce est listée mais son téléchargement répond 500, et un envoi simple du fichier retrouvé est refusé (409 « already exists »). Seul un envoi **avec remplacement** passe.

La liste des fichiers attendus :
```sql
select bucket_id, name, metadata->>'mimetype' as type from storage.objects order by 1, 2;
```
Les octets viennent de l'ancien projet s'il répond encore, sinon des originaux. Pour chacun, avec la clé `service_role` du nouveau projet (`TYPE`, `DOSSIER` et `CHEMIN` pris dans la liste, espaces et accents du chemin encodés) :
```bash
read -rs "CLE?Clé service_role : " && echo
```
```bash
printf 'header = "Authorization: Bearer %s"\nheader = "apikey: %s"\n' "$CLE" "$CLE" | curl --fail-with-body --config - -X POST -H "x-upsert: true" -H "Content-Type: TYPE" --data-binary @FICHIER "https://PROJET.supabase.co/storage/v1/object/DOSSIER/CHEMIN"
```
Il manque encore une sauvegarde des octets : c'est un lot à part, à ouvrir.

## Preuve
`docs/gestion/verif-sauvegarde-archive.mjs` rejoue ce parcours sur Postgres en mémoire (jamais sur la production) : base d'origine, export, chiffrement, déchiffrement, script SQL, base neuve : mêmes lignes dans toutes les tables, séquences remises. Les comptes y sont imités avec leurs colonnes calculées, et le script s'exécute avec un rôle qui n'est pas propriétaire de `auth` ni de `storage`, comme `postgres` sur Supabase. Il tourne dans la CI.

Essai de bout en bout sur une pile Supabase locale (29.11.2026, schéma à la migration 134, données fictives) : sauvegarde, pile détruite, pile neuve, marche ci-dessus avec le rôle `postgres`. Nombre de lignes et empreinte du contenu identiques dans les 68 tables, toutes remplies, séquences au-delà des numéros restaurés, second passage refusé. Pas encore essayé sur un projet Supabase en ligne.

L'imitation ne voit pas tout : après un changement des comptes, du stockage ou de `sqlDeRestauration`, refaire cet essai sur une base Supabase.

Les tests de rotation, d'échec et d'alerte sont dans `tests/gestion-sauvegarde-auto.test.js`.

## Sauvegarde de chaque nuit (depuis le 21.11.2026)

La sauvegarde de chaque nuit tourne sur GitHub, hors de ce dépôt (même format `.gsb`, même phrase de chiffrement). Elle se connecte avec le rôle `sauvegarde_gestion` (migration 66), qui n'a aucun droit sur les tables et ne peut qu'appeler `sauvegarde_tables()`, `sauvegarde_table()`, `sauvegarde_schema()` et `sauvegarde_noter()`. Gestion affiche un bandeau rouge aux administrateurs après 30 heures sans réussite (`sauvegarde_etat()`). La sauvegarde du Mac est coupée après la première nuit réussie sur GitHub.

**Pour restaurer, suivre uniquement « Restaurer après un sinistre » ci-dessus, avec le `restaurer.mjs` d'ici**, quel que soit l'endroit d'où vient le fichier. Après toute modification de `sauvegarde-lib.mjs` ou de `restaurer.mjs`, les recopier à côté de la sauvegarde de nuit et y mettre à jour la marche de restauration.

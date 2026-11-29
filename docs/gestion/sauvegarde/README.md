# Sauvegarde automatique de la base de Gestion (gratuite)

La base Supabase n'a aucune sauvegarde du fournisseur (pas de plan payant). Ce dossier la remplace : une tâche `launchd` sur le Mac de Jérémy exporte chaque jour la base en lecture seule, chiffre le fichier et le range hors du dépôt.

## Ce qui se passe
- **Quand** : toutes les heures et à l'ouverture de session. Le script ne fait quelque chose que si la sauvegarde du jour manque : un Mac éteint ou en veille rattrape dès qu'il se rallume.
- **Comment** : `supabase db query --remote=<projet> --read-only` (transaction en lecture seule, aucune écriture, aucune confirmation demandée). Pas de Docker, pas de `pg_dump`, pas de mot de passe de base.
- **Contenu** : toutes les tables de `public`, les comptes (`auth.users`, `auth.identities`, mots de passe hachés compris), la liste des dossiers de fichiers, et une photo du schéma (fonctions, politiques, déclencheurs). **Les fichiers joints eux-mêmes ne sont pas dans la base** : il y en a 0 aujourd'hui, le journal le signale s'il y en a.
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
1. Créer un nouveau projet Supabase (ou une base vide).
2. Recréer le schéma : exécuter `docs/gestion/schema.sql` puis, dans l'ordre numérique, les `docs/gestion/migration-N-*.sql` à partir de la 17 (la table des rappels sur téléphone n'est pas dans `schema.sql`).
3. Générer le script de données : `node restaurer.mjs <fichier.gsb> --sql restauration.sql`.
4. Exécuter `restauration.sql` sur la nouvelle base (SQL Editor ou `supabase db query --remote=<projet> -f restauration.sql`). **Il vide les tables de la sauvegarde avant de les recharger** : ne le lancer que sur la base à reconstruire. Il coupe les déclencheurs pendant le chargement et remet les séquences.
5. Mettre à jour l'adresse et la clé du projet dans `src/gestion/js/config.mjs` et la politique de sécurité de `netlify.toml` (`connect-src`, `img-src`), les secrets de la fonction `rappels` et le cron. Supprimer `restauration.sql` (données personnelles).

**Constaté le 29.11.2026 sur une base Supabase locale** : `restauration.sql` s'arrête sur une vraie base Supabase. Avec le rôle `postgres`, `restart identity cascade` est refusé (`must be owner of sequence refresh_tokens_id_seq`), puis le chargement des comptes bute sur la colonne calculée `auth.identities.email`. La preuve ci-dessous tourne sur une imitation des comptes et ne le voit pas. À corriger avant de compter dessus.

## Preuve
`docs/gestion/verif-sauvegarde-archive.mjs` rejoue ce parcours sur Postgres en mémoire (jamais sur la production) : base d'origine, export, chiffrement, déchiffrement, script SQL, base neuve : mêmes lignes dans les 30 tables, séquences remises. Il tourne dans la CI. Les tests de rotation, d'échec et d'alerte sont dans `tests/gestion-sauvegarde-auto.test.js`.

## Sauvegarde par GitHub (depuis le 21.11.2026)

La sauvegarde de chaque nuit tourne maintenant sur GitHub, dans le dépôt `TheRemless/gestion-sauvegardes` (script `outils/sauvegarder.mjs`, même format `.gsb`, même phrase de chiffrement). Elle se connecte avec le rôle `sauvegarde_gestion` (migration 66), qui n'a aucun droit sur les tables et ne peut qu'appeler `sauvegarde_tables()`, `sauvegarde_table()`, `sauvegarde_schema()` et `sauvegarde_noter()`. Gestion affiche un bandeau rouge aux administrateurs après 30 heures sans réussite (`sauvegarde_etat()`). La sauvegarde du Mac est coupée après la première nuit réussie sur GitHub. La marche à suivre pour restaurer est dans le README de ce dépôt.

## Une seule organisation (depuis le 29.11.2026)

Pour rendre ses données à un client, ou remettre un seul client sans toucher aux autres. La sauvegarde globale ne change pas. Depuis la racine du dépôt :

```bash
node docs/gestion/sauvegarde/organisation.mjs lister --projet identifiant-de-projet
```

```bash
node docs/gestion/sauvegarde/organisation.mjs exporter "Nom exact" --projet identifiant-de-projet --sortie ~/Documents/client.gso
```

```bash
node docs/gestion/sauvegarde/organisation.mjs sql ~/Documents/client.gso --sortie ~/Documents/restauration.sql
```

```bash
psql -X "<connexion à la base à remplir>" -f ~/Documents/restauration.sql
```

| Point | Comportement |
|---|---|
| Lecture | `--projet` lit par `supabase db query --read-only`, `--base <url>` par `psql` en lecture seule (Gestion-Test). Toutes les tables sont lues en une instruction |
| Contenu | Chaque table, par `organisation_id` ou par `entite_id` des entreprises du client, les tables filles par leur table mère, ses comptes (`auth.users`, `auth.identities`) |
| Jamais exporté | `sauvegarde_suivi`, `assistant_budget`, `assistant_alertes` (plateforme), et le compte de l'éditeur s'il n'est pas dans l'organisation |
| Fichiers joints | Listés (dossier, chemin, taille), **pas contenus** : ils se téléchargent depuis le stockage |
| Où | Jamais dans un dépôt git (refusé). Sans `--sortie`, dans `~/Documents/Sauvegardes Gestion/` |
| Restauration globale | `restaurer.mjs` refuse un export d'une organisation (son script viderait les tables de tous les clients) |
| Chiffrement | Même format et même phrase que la sauvegarde globale (trousseau, ou `GESTION_SAUVEGARDE_PHRASE`) |
| Remettre au client | `--pour-le-client ~/Documents/copie.json` : données lisibles, sans comptes de connexion, clés de notification, coût de l'IA ni événements bruts WhatsApp. Fichier en clair, à supprimer après envoi. Ne jamais donner la phrase globale |
| Restauration | Ajoute seulement. Refuse sans rien écrire si l'organisation existe déjà, si le schéma est trop ancien ou si une ligne en heurte une autre. Un numéro de journal déjà pris est remplacé |
| Isolation | Refus si une ligne ou une référence obligatoire appartient à une autre organisation. Une référence facultative est vidée et signalée |
| Après restauration | Recopier les fichiers dans le stockage. Chaque personne se reconnecte |

Pour remettre un client dont les données sont abîmées mais présentes, il faut d'abord les effacer : aucun outil ne le fait encore (voir `../exploitation.md`).

Preuve : `verif-organisation.mjs` (PGlite, deux organisations, base neuve et base partagée), et le 29.11.2026 sur Gestion-Test (export d'« Agence Test », restauration seule sur une base vide, puis à côté d'une autre organisation restée identique). Pas encore essayé sur le Supabase en ligne.

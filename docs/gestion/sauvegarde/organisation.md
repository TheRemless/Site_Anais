# Export et restauration d'une seule organisation (depuis le 29.11.2026)

Pour rendre ses données à un client, ou remettre un seul client sans toucher aux autres. La sauvegarde globale, celle du sinistre, est un autre outil, décrit dans [README.md](README.md) : sa restauration remplace toute la base, celle-ci ajoute un seul client. Depuis la racine du dépôt :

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
read -rs PGPASSWORD && export PGPASSWORD
```

```bash
psql -X -v ON_ERROR_STOP=1 "<connexion sans mot de passe>" -f ~/Documents/restauration.sql
```

```bash
unset PGPASSWORD
```

| Point | Comportement |
|---|---|
| Lecture | `--projet` lit par `supabase db query --read-only`, `--base <url>` par `psql` en lecture seule (Gestion-Test). Toutes les tables sont lues en une instruction |
| Contenu | Chaque table, par `organisation_id` ou par `entite_id` des entreprises du client, les tables filles par leur table mère, ses comptes (`auth.users`, `auth.identities`) |
| Jamais exporté | `sauvegarde_suivi`, `assistant_budget` et les autres tables de la plateforme, le compte de l'éditeur s'il n'est pas dans l'organisation. D'`assistant_alertes`, seules les clés qui commencent par l'identifiant du client (migration 156) |
| Événements WhatsApp sans organisation | Non exportés, listés à la fin de l'export. Marche à suivre plus bas |
| Fichiers joints | Listés (dossier, chemin, taille), **pas contenus** : `fichiers.mjs` les copie (plus bas) |
| Où | Jamais dans un dépôt git (refusé). Sans `--sortie`, dans `~/Documents/Sauvegardes Gestion/` |
| Restauration globale | `restaurer.mjs` refuse un export d'une organisation (son script viderait les tables de tous les clients) |
| Chiffrement | Même format et même phrase que la sauvegarde globale (trousseau, ou `GESTION_SAUVEGARDE_PHRASE`) |
| Remettre au client | `--pour-le-client ~/Documents/copie.json` : données lisibles, sans comptes de connexion, clés de notification, coût de l'IA ni événements bruts WhatsApp. Fichier en clair, à supprimer après envoi. Ne jamais donner la phrase globale |
| Restauration | Ajoute seulement. Refuse sans rien écrire si l'organisation existe déjà, si le schéma n'est pas celui de l'export ou si une ligne en heurte une autre. Un numéro de journal déjà pris est remplacé |
| Export ancien, base plus récente | Refusé : les reprises de données des migrations passées depuis ne seraient pas rejouées. Recréer le schéma à la date de l'export (commit de ce jour), restaurer, puis passer les migrations suivantes. Pour une base en service plus récente, `sql … --schema-different` lève le refus, après avoir relu les `update` des migrations ajoutées et les avoir rejoués sur ce client |
| Isolation | Refus si une ligne ou une référence obligatoire appartient à une autre organisation. Une référence facultative est vidée et signalée |
| Après restauration | Envoyer les fichiers (plus bas). Chaque personne se reconnecte |

## Identifiant et mots de passe

| Besoin | Où le lire, comment le donner |
|---|---|
| `identifiant-de-projet` | Supabase, le projet, Project Settings, General, Reference ID |
| Connexion à la base à remplir | Supabase, bouton Connect. Copier l'adresse **sans** le mot de passe (retirer `:[YOUR-PASSWORD]`) |
| Mot de passe de la base | `read -rs PGPASSWORD && export PGPASSWORD`, puis `unset PGPASSWORD`. Jamais sur la ligne de commande : elle reste dans l'historique et dans la liste des processus. `organisation.mjs` refuse une adresse qui en porte un |

## Les fichiers

La restauration n'écrit aucune fiche du stockage : les pièces jointes restaurées pointent vers un fichier absent tant qu'il n'est pas envoyé. **Télécharger les fichiers tant que la source existe**, le même jour que l'export. Sans source (projet perdu), ils sont perdus : rien ne les sauvegarde aujourd'hui.

| Variable | Valeur |
|---|---|
| `GESTION_STOCKAGE_URL` | `https://identifiant-de-projet.supabase.co`, identifiant lu dans Supabase, Project Settings, General, Reference ID |
| `GESTION_STOCKAGE_CLE` | Clé `service_role` du même projet (Project Settings, API Keys). Elle ouvre tout : la saisir par `read -rs`, puis `unset` |

Depuis le projet d'origine :

```bash
read -rs GESTION_STOCKAGE_CLE && export GESTION_STOCKAGE_CLE
```

```bash
GESTION_STOCKAGE_URL=https://identifiant-de-projet.supabase.co node docs/gestion/sauvegarde/fichiers.mjs telecharger ~/Documents/client.gso --dossier ~/Documents/fichiers-client
```

Vers le projet restauré, après le script SQL, avec **sa** clé et **son** adresse :

```bash
GESTION_STOCKAGE_URL=https://identifiant-de-projet.supabase.co node docs/gestion/sauvegarde/fichiers.mjs envoyer ~/Documents/client.gso --dossier ~/Documents/fichiers-client
```

```bash
unset GESTION_STOCKAGE_CLE
```

Chaque fichier en échec est nommé et la commande sort en erreur. Le dossier des fichiers sert aussi à les remettre au client ; le supprimer ensuite.

## Événements WhatsApp sans organisation

La fonction `whatsapp` écrit toujours l'organisation : une ligne sans elle est ancienne ou posée à la main. La liste affichée à l'export donne l'identifiant, le type et la date. Pour savoir à qui elle est, la lire dans SQL Editor et comparer le numéro de l'entreprise contenu dans `brut` à celui de `whatsapp_reglages` :

```sql
select e.id, e.recu_le, e.brut, r.organisation_id, r.numero
from whatsapp_evenements e cross join whatsapp_reglages r
where e.organisation_id is null and r.numero <> '' and position(r.numero in e.brut::text) > 0;
```

Vérifier dans `brut` que ce numéro est bien celui qui **reçoit** (un autre client peut l'avoir écrit comme expéditeur). Si c'est le cas, poser l'organisation puis refaire l'export :

```sql
update whatsapp_evenements set organisation_id = 'identifiant-de-l-organisation' where id = 'identifiant-de-l-evenement' and organisation_id is null;
```

Une ligne qui ne correspond à aucun numéro reste à la plateforme. Elle est effacée au plus tard après 90 jours (`purger_whatsapp`).

## Ce qui n'est pas couvert : effacer un client

Aucun outil n'efface une organisation. Un client dont les données sont abîmées mais présentes **ne peut donc pas être remis** par cette restauration, qui refuse une organisation déjà là. C'est un lot à part, avec la purge à la résiliation. Ne pas effacer à la main : l'état constaté le 29.11.2026 est le suivant.

| Geste ou donnée | Ce qui se passe |
|---|---|
| `delete from organisations` | Refusé, les entreprises la désignent |
| `delete from entites` | Refusé, les clients et d'autres tables les désignent |
| `documents_historique`, `documents_nets_corbeille`, `corbeille` | Aucune clé vers l'entreprise : leurs lignes resteraient après un effacement en cascade |
| `documents_nets` | Aucune clé vers l'entreprise, les lignes ne partent qu'avec leur document |
| Journal | À décider : effacer ou conserver |
| Comptes de connexion, fichiers du stockage | Rien ne les efface avec l'organisation |
| Sauvegardes | Les anciennes gardent le client |

Preuve : `verif-organisation.mjs` (PGlite, deux organisations, base neuve et base partagée), et le 29.11.2026 sur Gestion-Test (export d'« Agence Test », restauration seule sur une base vide, puis à côté d'une autre organisation restée identique). Pas encore essayé sur le Supabase en ligne.

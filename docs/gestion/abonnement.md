# Abonnement d'une agence (migrations 250 à 253)

Un seul statut : `organisations.statut`. Les dates sont dans `abonnements_organisation`. `organisation_transition()` est la seule porte, la base journalise et prévient à chaque passage.

| Statut | Écrire | Lire, exporter | IA et envois WhatsApp | Messages WhatsApp reçus | Formulaires du site | Comment on en sort |
|---|---|---|---|---|---|---|
| `essai` | oui | oui | oui | rangés | ouverts | fin d'essai (automatique), encaissement ou geste de l'éditeur |
| `actif` | oui | oui | oui | rangés | ouverts | échéance passée (automatique) |
| `impaye` | oui | oui | oui | rangés | ouverts | encaissement, ou fin de grâce (automatique) |
| `lecture_seule` | non | oui | non | rangés | ouverts | encaissement ou geste de l'éditeur |
| `suspendu` | non | export seul | non | rangés | ouverts | geste de l'éditeur seulement |

La fermeture d'une agence n'est pas un statut : elle vit dans `fermetures_organisation` (migration 249) et ne coupe rien pendant la rétractation. L'écran de l'éditeur lit sa date par `fermeture_en_cours()` si elle existe. Une agence suspendue peut toujours exporter ses données, télécharger ses fichiers et demander ou annuler sa fermeture.

Rien de ce qui arrive du monde extérieur n'est refusé, quel que soit le statut : message WhatsApp, accusé de remise, événement brut, demande du site.

Une date est un jour du calendrier de l'agence et elle est comprise. L'organisation éditrice est `hors_cycle` : la contrainte `organisations_hors_cycle` lui interdit tout autre statut que `actif`.

Restent ouverts en lecture seule : sa langue, désactiver un compte, lire ses notifications, marquer une conversation lue, la page Abonnement (`verrou_abonnement_exemptions()`).

## Ajouter une table

Terminer la migration par `select poser_verrou_abonnement();`. Sans cela, `verif-abonnement.mjs` échoue et nomme la table ; en production, `cron-abonnement.sql` la verrouille dans l'heure. Une table qu'une agence en lecture seule doit écrire s'ajoute à `verrou_abonnement_exemptions()`, avec sa raison.

## Mise en ligne

**Ordre avec le départ d'une agence : 248 et 249 avant 250, ou `select poser_verrou_abonnement();` aussitôt après elles.** Posée après sans cet appel, la 249 laisse l'agence exporter les notes privées de l'éditeur et ferme l'export et le départ à une agence suspendue. La 249 finit par cet appel elle-même, `verif-abonnement.mjs` le contrôle dans les deux ordres.

1. Migrations 250, 251, 252, 253, dans cet ordre, après les 245 et 246 (la 245 compare les politiques de lecture, la 251 n'en change aucune dans `public`).
2. L'écran. Dans un ordre ou dans l'autre, rien ne casse : sans les migrations, l'écran ne montre ni bandeau ni menu Abonnement. La 247 (second facteur) et la 249 (départ) peuvent passer avant ou après la 251 : `mon_organisation()` est greffée, jamais réécrite, et `poser_verrou_abonnement()` raccorde les fonctions de la 249 dès qu'elle les voit.
3. `cron-abonnement.sql`, deux tâches, à la main, quand un premier client existe. Sans lui, aucun statut ne change seul, et la liste des agences affiche « Date passée, statut pas encore changé ».

Retour : 253, 252, 251, 250, avant celui de la 249. Le retour 250 supprime dates, historique et encaissements.

## Les passages datés

`abonnement_echeances()` passe chaque heure, dans sa propre tâche : une erreur de pose des verrous (`poser_verrou_abonnement()`, l'autre tâche) ne l'arrête pas.

- Personne ne ferme sans avis. Un essai déjà fini et jamais averti, par exemple parce que la tâche a été posée en retard, reçoit d'abord un avis et garde sept jours.
- Plus de cinq fermetures d'un coup et plus du quart des agences ouvertes : aucune ne ferme, l'éditeur est prévenu une fois par jour. Après vérification des dates, `select abonnement_echeances(true);` passe outre.

## La clé de service

Le verrou ordinaire laisse passer la clé de service, parce que les messages et les demandes du site arrivent par elle. La Banque n'attend rien du dehors : ses six tables refusent aussi la clé de service (`verrou_service()`). Une table remplie seulement par une personne, à travers une fonction Edge, se traite de la même façon.

## Le drapeau d'effacement

Effacer une personne reste possible en lecture seule : les fonctions de la 248 posent `gestion.effacement` le temps du geste, et le verrou laisse alors passer les écritures faites par une fonction de la base (jamais une écriture directe). Hypothèse : un compte ne peut pas poser ce réglage lui-même. C'est vrai par l'API, qui n'expose pas `set_config`, et tant qu'aucune fonction ouverte ne pose un réglage au nom libre. `verif-abonnement.mjs` refuse une telle fonction.

## Écrire une garde

Le compte d'une agence suspendue n'a plus d'organisation : `mon_organisation()` rend vide et `est_super_admin()` rend faux. Une garde compare donc par `coalesce(x = mon_organisation(), false)` ou `is distinct from`. `verif-etancheite.mjs` rejoue chaque fonction ouverte aux comptes connectés avec une administration suspendue, contre une autre agence, et exige le même refus que pour une agence active.

## Fonctions Edge : second temps

Toutes les écritures faites avec la clé de service pour une personne, relevées sur `master` d50a307e. Seule la ligne « inviter » ferme quelque chose que la base laisse ouvert, les autres améliorent un message.

| Fonction | Écrit pour une personne | Fermé aujourd'hui par | Ligne à ajouter |
|---|---|---|---|
| `invitation/index.ts` | comptes, `profils`, `membres`, `journal` (88, 127, 130) | suspendue : `est_super_admin()` refuse. **Lecture seule : ouvert**, sans danger pour les données : le compte invité naît en lecture seule et ne peut rien écrire | après 97 : `const ouvert = await admin.rpc("organisation_peut_ecrire", { p_org: organisation }); if (ouvert.error) return json({ erreur: "base" }, 500); if (ouvert.data !== true) return json({ erreur: "abonnement" }, 403);` |
| `banque/index.ts` | `banque_*` (106 à 120, 273 à 289, 376 à 408) | la base, `verrou_service()` | après 95, avant de lire le fichier ou d'appeler l'IA : `const ouvert = await admin.rpc("organisation_peut_ecrire", { p_org: compte.organisation_id }); if (ouvert.data !== true) return json({ erreur: "abonnement" }, 403);` |
| `whatsapp-envoi/index.ts`, `piece.js`, `voucher.js` | `whatsapp_propositions`, `whatsapp_messages` (112, 120, 179, 199 ; 130 ; 216) | `whatsapp_peut_ecrire` (81 ; 33 ; 80) | après le refus, appeler `sb.rpc("organisation_ecrit")` et répondre `abonnement` si elle rend faux |
| `whatsapp-preparer/index.ts` | file de préparation | `whatsapp_peut_ecrire` (48) | idem |
| `agent/index.ts`, `assistant/index.ts` | `assistant_journal` (1370, 1399 ; 357) | `quota_ia_reserver` | `_socle/quota.js` 122 : recopier `cause: r.cause` dans le corps du refus |
| `ameliorations/index.ts` | `ameliorations` (134, 143) | réservée à l'organisation éditrice | rien |
| `rappels/index.ts` | aucune personne, des rappels à l'équipe | rien : une équipe suspendue en recevrait encore | 107, 298 et 716 : lire aussi `statut`, puis retirer les entreprises d'une organisation `suspendu`. En lecture seule, les rappels continuent exprès |
| `_socle/notifications-catalogue.js` | | | `abonnement.impaye` et `abonnement.restreint` : `push: true`, avec la même valeur dans `notifications_types` par une migration |

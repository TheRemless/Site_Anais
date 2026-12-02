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

1. Migrations 250, 251, 252, 253, dans cet ordre, après les 245 et 246 (la 245 compare les politiques de lecture, la 251 n'en change aucune dans `public`).
2. L'écran. Dans un ordre ou dans l'autre, rien ne casse : sans les migrations, l'écran ne montre ni bandeau ni menu Abonnement. La 247 (second facteur) et la 249 (départ) peuvent passer avant ou après la 251 : `mon_organisation()` est greffée, jamais réécrite, et `poser_verrou_abonnement()` raccorde les fonctions de la 249 dès qu'elle les voit.
3. `cron-abonnement.sql`, à la main, quand un premier client existe. Sans lui, aucun statut ne change seul, et la liste des agences affiche « Date passée, statut pas encore changé ».

Retour : 253, 252, 251, 250, avant celui de la 249. Le retour 250 supprime dates, historique et encaissements.

## Fonctions Edge : second temps

Rien n'est obligatoire pour que le statut tienne : la base refuse déjà les envois WhatsApp (`whatsapp_peut_ecrire`), le message de nuit, l'IA (`quota_ia_reserver`) et l'écran du chauffeur. Restent les lignes suivantes.

| Fichier | Ligne | À ajouter | Pourquoi |
|---|---|---|---|
| `rappels/index.ts` | 107, 298 et 716 | lire `statut` avec `id, fuseau`, puis retirer de `entites.data` les entreprises d'une organisation `suspendu` ou `ferme` | les rappels partent sous la clé de service : une équipe suspendue en recevrait encore. En lecture seule, ils continuent exprès (les clients voyagent) |
| `invitation/index.ts` | après 92 | pour une invitation seulement : `const ouvert = await admin.rpc("organisation_peut_ecrire", { p_org: organisation }); if (ouvert.data === false) return json({ erreur: "abonnement" }, 403);` | la clé de service crée encore un compte en lecture seule |
| `_socle/quota.js` | 122 | recopier `cause: r.cause` dans le corps du refus | l'écran dirait « abonnement à régler » au lieu de « option inactive » |
| `whatsapp-envoi/index.ts` 83, `piece.js` 33, `voucher.js` 80, `whatsapp-preparer/index.ts` 48, `agent/index.ts` 322 et 386 | | après un refus, appeler `sb.rpc("organisation_ecrit")` et répondre `abonnement` si elle rend faux | le refus est déjà là, seul son texte est général (« droit manquant ») |
| `_socle/notifications-catalogue.js` | `abonnement.impaye` et `abonnement.restreint` | `push: true`, avec la même valeur dans `notifications_types` par une migration | l'avis est rangé au centre de notifications, qui n'a pas encore d'écran, et le courriel n'est pas branché |

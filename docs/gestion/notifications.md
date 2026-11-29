# Notifications de Gestion : socle serveur (lot L19)

Un seul chemin pour tout ce qui notifie une personne : l'émetteur appelle `notifier()`, la base écrit une notification par destinataire (le centre, la cloche du lot L20) et met en file les push de ses appareils ; le distributeur (fonction `notifications`) les envoie. Aucun émetteur n'est encore branché : `rappels`, `demande-site`, WhatsApp et l'Assistant envoient toujours leurs push eux-mêmes jusqu'au lot L21.

## Pièces

| Pièce | Fichier | Rôle |
|---|---|---|
| Catalogue | `supabase/functions/_socle/notifications-catalogue.js` | types, catégorie, urgence, canaux par défaut, fenêtre de regroupement, durée de vie, titres de résumé par langue, textes des raisons. Copié dans `notifications_types` par la migration 177 ; `tests/gestion-notifications.test.js` échoue si les deux divergent |
| Tables | `migration-177-notifications.sql` | `notifications` (une ligne par personne, lu, archive, purge à 90 jours), `notifications_envois` (une ligne par canal et par appareil), `notifications_types` |
| Émission | `notifier(p_org, p_type, p_cible, p_donnees, p_cle_unique, p_cle_groupe)` | clé de service seulement. Résout les destinataires, applique les préférences, écrit le centre et la file des push |
| Préférences | `migration-178-preferences-notifications.sql` | `preferences_notifications` : organisation, rôle, personne ; heures de silence ; reprise de l'organisation d'origine |
| Enveloppe | `supabase/functions/_socle/notifier.js` | met en forme le texte dans chaque langue, vérifie l'appel, réveille le distributeur pour l'urgent |
| Distributeur | `supabase/functions/notifications/` | prend les push dus, regroupe, envoie, retire les appareils 404 et 410 |
| Cron | `cron-notifications.sql` | distributeur chaque minute, purge chaque nuit |
| Contrôle | `verif-notifications.mjs` | PGlite : unicité, étanchéité, préférences, silence, regroupement, distributeur, purge, retours |

## Appeler `notifier()` depuis une fonction (lot L21)

```js
import { notifier } from "../_socle/notifier.js";

await notifier(db, {
  organisation: orgId,
  type: "site.demande_recue",
  cible: { permission: "dossiers.ecrire", entites: [entiteId] },
  texte: (langue) => (langue === "en" ? { titre: "New website request", corps } : { titre: "Nouvelle demande du site", corps }),
  lien: `#/demandes?d=${id}&entite=${entiteId}`,
  entite: entiteId,
  donnees: { demande: id },
  cleUnique: `demande:${id}`,
  cleGroupe: `demandes:${entiteId}`,
});
```

`db` est un client créé avec la clé de service. Le résultat : `{ creees, doublons, coupees, envois, immediats, reveil_sql, reveil }`.

Écran verrouillé : `texte(langue)` peut rendre aussi `titre_push` et `corps_push`, le texte du push quand le centre montre un nom de client, un extrait de message ou un montant. Sans eux, le push reprend le titre et le corps du centre.

### Depuis la base (déclencheur, fonction SQL)

Un émetteur SQL appelle `notifier_sans_echec(...)` (mêmes paramètres) : une panne de notification n'annule jamais l'écriture qui l'a provoquée. Ses textes viennent des `gabarits` du type (`notifications_types.gabarits`, `{ fr: { titre, corps, titre_push, corps_push }, en: {…} }`), où `{cle}` prend la valeur de `p_donnees.valeurs.cle`. Le lot qui branche l'émetteur pose ces gabarits dans la migration et dans le catalogue. L'urgent réveille le distributeur par `pg_net` si les secrets Vault `notifications_url` et `notifications_jeton` existent (`cron-notifications.sql`), sinon au cron de la minute.

### La cible

| Clé | Qui | Raison posée |
|---|---|---|
| `personnes: [user_id…]` | personnes nommées, actives, de l'organisation | `raison` fournie (`responsable`, `attribuee`, `auteur`), sinon `personne` |
| `permission: "droit"` + `entites` | administrateurs de l'organisation et membres dont le rôle, à portée « toute », porte ce droit (ou « tous droits ») dans une de ces entreprises ; sans `entites`, l'entreprise de la notification, sinon toutes. Un rôle « mes dossiers » n'est jamais atteint ainsi : le nommer dans `personnes` quand l'objet est le sien | `permission:droit` |
| `administrateurs: true` | administrateurs actifs de l'organisation | `administrateur` |
| `plateforme: true` | l'éditeur (`profils.plateforme`), quelle que soit son organisation | `plateforme` |
| `sauf: [user_id…]` | jamais destinataires (l'auteur d'une attribution) | |
| `langue: "th"` | langue imposée à tous les destinataires de l'appel (partenaire chauffeur, L34), avec `langues: ["fr", "en", "th"]` côté `notifier.js` | |

Plusieurs clés s'additionnent sans doublon ; une personne nommée garde sa raison. Une entreprise d'une autre organisation, un type inconnu, un appel sans titre ou un lien hors de l'outil sont refusés.

### Les deux clés

- `cleUnique` : rejouer le même événement ne crée pas de seconde ligne pour la même personne et le même type (`notifications_cle_unique_type`). À donner à chaque émetteur qui peut repasser (cron, reprise d'un webhook).
- `cleGroupe` : les push normaux d'un même groupe, sur le même appareil, partent ensemble à la fin de la fenêtre du type, en un seul message « 3 nouvelles demandes du site ». Le regroupement se fait au serveur parce que `tag` est sans effet sur Safari iOS.

## Envoi

| Urgence | Quand le push part |
|---|---|
| urgente | tout de suite : `notifier.js` réveille la fonction `notifications`, le cron de la minute rattrape un réveil manqué |
| normale, basse | à la fin de la fenêtre du type (0 à 2 min), au passage suivant du cron |

- Heures de silence : lues sur la ligne générale de la personne (sinon de l'organisation), dans `organisations.fuseau` (un fuseau inconnu est refusé à l'écriture par le déclencheur `organisations_fuseau_valide` de la migration 157, seul contrôle du fuseau ; une valeur inconnue est lue en UTC, avec un avertissement dans les journaux). Un push prévu dans la plage part à la fin de la plage. L'urgent passe si « laisser passer l'urgent » est vrai (vrai par défaut).
- Un push pas encore parti expire au bout du `ttl` du type, compté depuis l'heure où il a le droit de partir (fin de la fenêtre ou du silence) ; la notification reste au centre.
- Le droit est revérifié avant chaque push et à chaque lecture du centre : compte désactivé ou passé dans une autre organisation, administrateur retiré, droit `permission:…` perdu dans les entreprises vérifiées à l'émission. La notification devient invisible et son push est annulé. Une personne nommée (`responsable`, `attribuee`, `auteur`) garde la sienne tant que son compte et son organisation ne changent pas.
- Une notification lue avant le départ de son push n'est pas poussée.
- 404 ou 410 du service de push : l'abonnement de l'appareil est supprimé. Autre échec : nouvelle tentative une, puis deux minutes plus tard (après la fin des heures de silence s'il y tombe), abandon après trois.
- Chaque envoi a 10 s pour répondre ; les résultats sont notés par paquets de 20 groupes. Une fonction coupée en plein passage ne fait repartir, 5 minutes plus tard, que le paquet en cours (livraison « au moins une fois »).
- Une notification archivée ou lue avant le départ de son push n'est pas poussée.
- Type avec `absence` (l'Assistant : 30 s) : si l'outil est ouvert sous les yeux de la personne depuis moins de ce délai, la notification reste au centre, sans push. L'écran signale sa présence par `signaler_presence()` (L20, toutes les 20 s quand la page est visible).
- Type avec `groupeType` (message WhatsApp reçu) : sur un appareil, tous les push dus de ce type partent en un seul message, quelle que soit la conversation.
- Les heures de silence sont fixées à l'émission : changer sa plage ne déplace pas les push déjà en file.
- Charge du push : `{ titre, corps, url, tag, type, nonlus }`, 3 000 octets au plus ; le lien fait 500 caractères au plus. `nonlus` servira à la pastille (`setAppBadge`, L20). `tag` vaut `n-<cleGroupe>` ou `gestion` (comme les rappels d'aujourd'hui).
- Le courriel figure au catalogue et dans les préférences, mais aucun courriel n'est envoyé : aucun canal n'est branché.

## Préférences

Une ligne vise un type ou une catégorie (ou rien), un canal (`centre`, `push`, `email`, ou tous) et dit `actif`. Résolution pour une personne : sa ligne, puis celle de son rôle dans l'entreprise de la notification, puis celle de l'organisation, puis le catalogue. Dans un niveau, la plus précise l'emporte (type et canal, type, catégorie et canal, catégorie, canal seul, générale). Couper le centre supprime la notification pour cette personne ; couper le push la laisse au centre. Une ligne générale (sans type ni catégorie) ne peut que couper : « tout couper » est un interrupteur de la personne, rallumer se fait par catégorie ou par type. Une ligne générale ne rallume donc jamais ce que l'organisation a coupé.

Droits : chacun écrit ses lignes ; un administrateur écrit celles de l'organisation et des rôles. Personne ne lit les lignes personnelles d'un autre.

Reprise de l'organisation d'origine (rejouable, jamais écrasée) : push coupé pour `whatsapp`, `assistant`, `paiement`, `tache`, `quota`, `abonnement`, `version` ; courriel coupé partout ; pour chaque personne qui a coupé « Rappel 1 h avant » (`profils.rappel_h1`), push coupé pour `rappel.h1` et `rappel.depart_demain`. Restent poussés comme aujourd'hui les rappels, les demandes du site, le suivi des améliorations et les alertes de la plateforme. Une nouvelle organisation prend les défauts du catalogue.

## Mise en ligne (pas faite par le lot)

1. Migration 157 (PR 375) déjà passée, puis 177 et 178 (aucune donnée existante touchée). La 178 refuse de passer sans la 157.
2. `supabase functions deploy notifications` (les secrets `VAPID_*`, `RAPPELS_SECRET` existent déjà).
3. `cron-notifications.sql`.

Retour : `cron.unschedule` des deux jobs, `retour-178`, puis `retour-177`.

## Pour L20 (écran) et L21 (émetteurs)

- L20 lit `notifications` (RLS : les siennes, dans son organisation, `archive_le` vide pour le centre), appelle `marquer_notifications_lues(ids)` ou `marquer_notifications_lues()` pour tout, `marquer_notifications_lues_groupe(cle)` à l'ouverture d'un objet (conversation de l'Assistant ou WhatsApp), `archiver_notifications(ids)` pour retirer du centre, `signaler_presence()` quand la page est visible, s'abonne au temps réel de `notifications` (déjà dans la publication), lit et écrit `preferences_notifications`, affiche les raisons avec `RAISONS` du catalogue. Le service worker reçoit `nonlus` dans chaque push.
- L21 remplace chaque `webpush.sendNotification` par `notifier()` avec une `cleUnique` stable. La preuve « mêmes destinataires » est l'instantané des envois de L21 : la reprise ne porte que les canaux. Après L21, l'interrupteur « Rappel 1 h avant » du profil doit écrire la préférence (ou disparaître) : `profils.rappel_h1` n'est repris qu'une fois. Le rappel une heure avant du partenaire (`rappels/partenaire.js`) le lit encore : à reprendre en L34.
- Points de passage des vagues 2 : `whatsapp_signaler` (147) et le bloc d'insertion de `assistant_signaler_fin` (143) appellent `notifier_sans_echec()` avec les gabarits de leurs types, `cle_unique` `<type>:<message_id>` (attribution : `<type>:<conversation>:<horodatage>`, Assistant : `<type>:<conversation>:<fini_le>`), puis `notifications_evenements` et sa ligne dans `purger_whatsapp` sont supprimées. Lecteurs WhatsApp : `permission: "whatsapp.lire"` suffit désormais (portée « toute » exigée). La pastille de l'Assistant (`agent_reponses_non_vues`) et `lu_le` doivent n'être qu'un seul état : `cle_groupe` `assistant:<conversation>`, et `agent_reponse_vue()` appelle `marquer_notifications_lues_groupe()`.
- `verif-notifications` tourne dans la CI.

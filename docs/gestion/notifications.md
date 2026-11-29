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

`db` est un client créé avec la clé de service. Le résultat : `{ creees, doublons, coupees, envois, immediats, reveil }`.

### La cible

| Clé | Qui | Raison posée |
|---|---|---|
| `personnes: [user_id…]` | personnes nommées, actives, de l'organisation | `raison` fournie (`responsable`, `attribuee`, `auteur`), sinon `personne` |
| `permission: "droit"` + `entites` | administrateurs de l'organisation et membres dont le rôle porte ce droit (ou « tous droits ») dans une de ces entreprises ; sans `entites`, l'entreprise de la notification, sinon toutes | `permission:droit` |
| `administrateurs: true` | administrateurs actifs de l'organisation | `administrateur` |
| `plateforme: true` | l'éditeur (`profils.plateforme`), quelle que soit son organisation | `plateforme` |
| `sauf: [user_id…]` | jamais destinataires (l'auteur d'une attribution) | |

Plusieurs clés s'additionnent sans doublon ; une personne nommée garde sa raison. Une entreprise d'une autre organisation, un type inconnu, un appel sans titre ou un lien hors de l'outil sont refusés.

### Les deux clés

- `cleUnique` : rejouer le même événement ne crée pas de seconde ligne pour la même personne (`notifications_cle_unique`, unique par personne). À donner à chaque émetteur qui peut repasser (cron, reprise d'un webhook).
- `cleGroupe` : les push normaux d'un même groupe, sur le même appareil, partent ensemble à la fin de la fenêtre du type, en un seul message « 3 nouvelles demandes du site ». Le regroupement se fait au serveur parce que `tag` est sans effet sur Safari iOS.

## Envoi

| Urgence | Quand le push part |
|---|---|
| urgente | tout de suite : `notifier.js` réveille la fonction `notifications`, le cron de la minute rattrape un réveil manqué |
| normale, basse | à la fin de la fenêtre du type (0 à 2 min), au passage suivant du cron |

- Heures de silence : lues sur la ligne générale de la personne (sinon de l'organisation), dans `organisations.fuseau`. Un push prévu dans la plage part à la fin de la plage. L'urgent passe si « laisser passer l'urgent » est vrai (vrai par défaut).
- Un push pas encore parti expire au bout du `ttl` du type ; la notification reste au centre.
- Une notification lue avant le départ de son push n'est pas poussée.
- 404 ou 410 du service de push : l'abonnement de l'appareil est supprimé. Autre échec : nouvelle tentative une, puis deux minutes plus tard, abandon après trois.
- Charge du push : `{ titre, corps, url, tag, type, nonlus }`, 3 000 octets au plus. `nonlus` servira à la pastille (`setAppBadge`, L20). `tag` vaut `n-<cleGroupe>` ou `gestion` (comme les rappels d'aujourd'hui).
- Le courriel figure au catalogue et dans les préférences, mais aucun courriel n'est envoyé : aucun canal n'est branché.

## Préférences

Une ligne vise un type ou une catégorie (ou rien), un canal (`centre`, `push`, `email`, ou tous) et dit `actif`. Résolution pour une personne : sa ligne, puis celle de son rôle dans l'entreprise de la notification, puis celle de l'organisation, puis le catalogue. Dans un niveau, la plus précise l'emporte (type et canal, type, catégorie et canal, catégorie, canal seul, générale). Couper le centre supprime la notification pour cette personne ; couper le push la laisse au centre.

Droits : chacun écrit ses lignes ; un administrateur écrit celles de l'organisation et des rôles. Personne ne lit les lignes personnelles d'un autre.

Reprise de l'organisation d'origine (rejouable, jamais écrasée) : push coupé pour `whatsapp`, `assistant`, `paiement`, `tache`, `quota`, `abonnement`, `version` ; courriel coupé partout. Restent poussés comme aujourd'hui les rappels, les demandes du site, le suivi des améliorations et les alertes de la plateforme. Une nouvelle organisation prend les défauts du catalogue.

## Mise en ligne (pas faite par le lot)

1. Migrations 177 puis 178 (aucune donnée existante touchée).
2. `supabase functions deploy notifications` (les secrets `VAPID_*`, `RAPPELS_SECRET` existent déjà).
3. `cron-notifications.sql`.

Retour : `cron.unschedule` des deux jobs, `retour-178`, puis `retour-177`.

## Pour L20 (écran) et L21 (émetteurs)

- L20 lit `notifications` (RLS : les siennes, dans son organisation), appelle `marquer_notifications_lues(ids)` ou `marquer_notifications_lues()` pour tout, s'abonne au temps réel de `notifications` (déjà dans la publication), lit et écrit `preferences_notifications`, affiche les raisons avec `RAISONS` du catalogue. Le service worker reçoit `nonlus` dans chaque push.
- L21 remplace chaque `webpush.sendNotification` par `notifier()` avec une `cleUnique` stable, et ajoute `verif-notifications` à la boucle de la CI si L1 ne l'a pas déjà rendue automatique.

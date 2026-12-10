# Corriger un problème de l'Assistant (méthode pour Claude Code)

Quand quelqu'un dit à l'Assistant qu'il se trompe, ou écarte une carte, un **incident** est noté (migration 290). L'éditeur le voit dans **Boîte > Assistant** (`#/retours/assistant`) et reçoit une notification. Cette page dit comment le corriger, de l'incident au cas de rejeu.

Règles : la production est lue en **lecture seule** ; rien n'est fusionné, migré ni déployé sans le oui de Jérémy ; le dépôt est **public** (aucun nom de client, d'hôtel, de partenaire ni numéro dans le code, les tests, les commits ou la PR).

## 1. Lire

```bash
node scripts/exporter-incidents-assistant.mjs --id <uuid>
```

Écrit `~/Desktop/Claude Plugins/assistant-incidents/AAAA-MM-JJ-<début de l'id>.md` : la discussion entière (messages et appels d'outils), les cartes, ce qui a été validé, les réservations créées et le dossier relié. Sans `--id` : tous les « nouveau » et « analyse ». Ce fichier contient des données réelles : il ne quitte pas la machine. Seules les discussions de l'organisation de l'éditeur sont exportées. D'une autre organisation, l'incident ne garde ni message, ni nom, ni contenu de carte : seulement le genre, le statut et les codes relevés.

Passer l'incident « En analyse » dans la Boîte.

## 2. Suivre le fil jusqu'à la réservation

Dans l'ordre, sans sauter d'étape :

1. **Ce que la personne a demandé** (`agent_messages`, rôle `user`) : relire mot à mot, y compris ce qu'elle a collé.
2. **Ce que le modèle a fait** (blocs `tool_use` et leurs `tool_result`) : quels outils, quels arguments, quelles réponses. Un outil qui a rendu « introuvable » ou une liste vide explique souvent la suite.
3. **La carte** (`agent_cartes.donnees` et `avertissements`) : comparer champ par champ avec l'appel d'outil. Une différence vient de la fonction (`supabase/functions/agent/outils.js`, `proposer`), pas du modèle.
4. **L'écran** : comparer la carte et la réservation écrite (`reservations`, `details`, `partenaire_id`, `paye_sur_place`). Une différence vient de l'écran (`src/gestion/js/views/agent.mjs`, `agent-valider.mjs`, `demande.mjs`) ou de la base.
5. **Le voucher et la facture** : type de voucher (`operations-calc.mjs`, `typeVoucher`), libellé, sens du trajet, mode de paiement.

## 3. Trouver la cause dans le code avant de toucher au prompt

La cause est presque toujours dans le code : un champ ignoré, un défaut appliqué en silence, une règle déduite de mots, un outil qui ne rend pas l'information. Chercher dans cet ordre :

| Symptôme | Où regarder d'abord |
|---|---|
| Mauvais type de voucher, mauvais sens de trajet | `operations-calc.mjs` (`typeVoucher`, `typeVoucherDeduit`), famille et groupe de la prestation |
| Prix vide ou refusé | `outils.js` (`serviceDepuis`, `montantsAnnonces`, contrôle des nets) |
| Partenaire, paiement | `outils.js` (partenaire nommé, `regles.mode_reglement`), `reservationDepuisCarte` |
| Champ perdu entre carte et réservation | `agent-valider.mjs`, `demande.mjs`, `reservations.mjs` |
| Client en double | `chercher_clients`, la préparation du dossier |
| Le modèle comprend mal alors que les outils disent juste | description de l'outil (`outils.js`), puis consignes (`prompt.js`) |

Une consigne ajoutée sans cas qui la prouve ne corrige rien : elle ne se vérifie pas.

Noter la cause dans la Boîte (« Cause présumée »).

## 4. Écrire le cas, puis corriger

```bash
node scripts/incident-vers-cas.mjs <uuid>
```

Crée `tests/assistant-rejeu/cas/incident-xxxxxxxx.json` en **brouillon**, avec des noms, hôtels, numéros et montants inventés. À faire à la main :

- Relire tout le fichier : aucun nom réel, aucun montant réel.
- Écrire dans `reservations` ce qui **aurait dû** être écrit (le script part de ce qui l'a été, c'est-à-dire du bug).
- Retirer `brouillon` et `a_relire`.

Puis, dans cet ordre : `npm run rejeu` (le cas doit **échouer** avant la correction), corriger, `npm run rejeu` (il passe), `npm run build && npm test`.

Rejouer avec le vrai modèle, si une clé est disponible et que la cause touche au modèle (payant, jamais par `npm test`) :

```bash
ANTHROPIC_API_KEY=… npm run rejeu:modele -- --cas incident-xxxxxxxx --plafond 0.5
```

## 5. Fermer

1. Ouvrir la PR (relue avec `/code-review`), coller son lien dans la Boîte, passer « Corrigé ».
2. Après le oui, la fusion et la mise en ligne :

```bash
node scripts/verifier-incident.mjs <uuid> --appliquer
```

Le script rejoue le cas et ne passe l'incident à « Vérifié » que s'il passe. Sans `--appliquer`, il n'écrit rien et montre le SQL. « Vérifié » ne se pose pas à la main : la base le refuse sans cas ni PR.

Un incident qui n'est pas un défaut (carte écartée parce que le client a changé d'avis) : « Sans suite ».

## Le format d'un cas

| Champ | Ce qu'il dit |
|---|---|
| `id`, `titre`, `origine`, `incident` | L'identifiant est le nom du fichier ; `incident` relie le cas à la Boîte |
| `entreprise` | `excursions` (Secret), `taxi` ou `agence` (ZTP), celle de la démonstration |
| `catalogue` | Les partenaires et prestations inventés que le cas crée ; `@alias` les désigne dans les entrées |
| `messages` | Les messages de la personne ; `{J+3}` vaut la date dans trois jours |
| `etapes` | Pour chaque carte : `outil`, `entree`, `carte` (avertissements attendus ou absents, champs des services), `reservations` écrites |
| `lecture` | Facultatif : ce que « Coller une demande » doit lire dans un texte, sans modèle |
| `modele` | L'outil attendu en mode « vrai modèle » |

Il n'y a pas de dossier de skills de projet dans le dépôt : cette page tient lieu de méthode.

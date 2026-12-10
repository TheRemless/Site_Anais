# Signaler, retours à l'éditeur et journal d'usage (refonte, 06.12.2026)

Rien de ce lot n'est appliqué ni déployé : il part avec la mise en ligne groupée de la refonte, sur le oui de Jérémy.

## Ce que c'est
- **Signaler** (`window.G_SIGNALER.ouvrir({ ecran, dossierId })`, `src/gestion/js/retours-signaler.mjs`) : « Ce truc ne va pas » dans la feuille Dire. La personne dit ce qui ne va pas, le modèle (Haiku 5.5, fonction `retours`) pose deux ou trois questions courtes, elle relit le résumé, choisit la gravité et envoie. Sans modèle (plafond de l'Assistant atteint, limite du jour, panne, hors ligne), le retour part sans questions ni résumé. L'image de l'écran est décochée à chaque retour, masquée avant la photo, stockée en privé.
- **Mes retours** (`#/retours`) : l'état de chaque retour, le fil des réponses, « C'est réglé pour moi », « Toujours pareil », « Ajouter une précision », « Retirer » (seulement tant que rien n'a été répondu).
- **Boîte** (`#/retours/boite`) et **Usage** (`#/retours/usage`) : l'éditeur seul (`peut_voir_retours()`, contrôlé en base). Répondre, changer l'état, préparer la correction (texte public relu, le dépôt est public).
- **Ce que l'outil note** (`#/retours/notes`) : le journal d'usage, ÉTEINT tant que la personne n'a pas touché « Accepter ». Pause, effacement et « Éteindre le journal » (accord retiré, tout effacé) à tout moment, la pause se voit chez l'éditeur, conservation 90 jours. Les tables `usage_*` sont exclues de la sauvegarde de nuit (`sauvegarde-lib.mjs`) : un journal effacé ne reste pas douze mois dans les sauvegardes.
- L'éditeur peut **supprimer** un retour (ligne, notifications, image). Aucune purge automatique des retours : durée à décider.

## Ordre de mise en ligne
1. Sauvegarde de la base (branche `sauvegardes`).
2. Migrations 275, 276, 277 (`docs/gestion/migration-27X-*.sql`), après la 262 et celles des autres lots. `retour-27X-*.sql` les défont. La 275 ajoute `retours` à `assistant_journal_usage_check` : à jouer AVANT le déploiement de la fonction.
3. `docs/gestion/cron-usage.sql` à la main (job `usage-purge`).
4. Fonction `retours` (actions `questions`, `resume`, `noms`, `ticket`) : `supabase functions deploy retours`. Secrets déjà posés pour l'Assistant et les améliorations (`ANTHROPIC_API_KEY`, `ASSISTANT_ORIGINES`, `GITHUB_ISSUES_TOKEN`) ; sans le dernier, « Préparer la correction » répond « non configuré » et le reste marche.
5. Le site (aucun réglage).

## Qui lit les retours
`peut_voir_retours()` : un compte actif de l'organisation éditrice (`organisation_editrice()`) qui est `super_admin` OU `plateforme`. Si l'administration de cette organisation compte d'autres personnes que l'éditeur, elles lisent aussi tous les retours : à resserrer (`est_plateforme()` seul) avant l'ouverture à une autre agence.

## Le texte d'un ticket (dépôt public)
Il n'est jamais prérempli avec les mots de la personne : l'éditeur écrit les deux lignes « ce qui se passe » et « attendu » (écran, mode, appareil et gravité sont donnés). Ses mots sont montrés à côté, nettoyés avec les noms de l'entreprise du retour (action `noms`). La fonction refuse en plus noms, hôtels, montants (chiffres et lettres, avec monnaie), numéros, courriels, adresses, `@pseudo`, domaines, références, chiffres et écritures non latins ; elle charge tous les noms de l'entreprise du retour et refuse la publication si elle ne peut pas les lire.

## Ce que le journal ne garde jamais
Aucune colonne de texte libre dans `usage_*` : un écran, une famille de geste (`retours-codes.mjs`), un genre, une durée, un appareil. La base refuse tout code hors liste (`usage_codes`). Jamais le texte d'un bouton, d'un champ ou d'un message, jamais un nom, un numéro ni un montant. Le code lit le titre d'une fenêtre ouverte pour la ranger dans une famille (encaisser, voucher…), sans le garder.

## Contrôles
- `node --test tests/gestion-retours.test.js tests/gestion-retours-codes.test.js tests/gestion-retours-fonction.test.js`
- SQL (PGlite hors dépôt) : `docs/gestion/verif-signaler.mjs` (275), `verif-usage.mjs` (276 et 277), `verif-retours.mjs` (tous les retours arrière).
- Navigateur : `cd tests/navigateur && npx playwright test "signaler.spec"` (guillemets : le filtre se lit comme un chemin).

## Limites connues
- « Refaite à la main » est une déduction (la même tâche manuelle dans les 3 minutes). Une semaine d'une seule personne donne peu de cas.
- Les retours et leurs images ne sont pas purgés (aucune durée décidée). Un retour qui citerait un client n'est pas nettoyé par l'effacement d'un client.
- La synthèse du lundi par le modèle (propositions de la maquette) n'est pas faite : les chiffres sont ceux de la base, sans proposition inventée.

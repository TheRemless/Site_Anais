# Ce que la CI vérifie et ce qu'elle ne vérifie pas

La CI (`.github/workflows/ci.yml`) tourne sur chaque PR et sur master après chaque fusion. Une CI verte n'est pas une preuve que l'outil marche en production.

| Job | Ce qu'il vérifie | Quand |
|---|---|---|
| `test` | Cliquet des plafonds contre la base, build du site, `npm test` (calculs et données, sans écran), contrôles SQL sur un Postgres en mémoire | Toujours |
| `fonctions` | Les fonctions edge avec Deno 2.1.4, la version du runtime Supabase : syntaxe, imports, noms inconnus, types sous plafond, lint réduit aux vrais défauts | `supabase/` change |
| `navigateur` | La démo dans Chromium : menus par utilisateur et entreprise, adresses, dix parcours en deux largeurs et deux langues, reprise d'une démo de la version en ligne. Joué sur deux machines (`navigateur-part`, moitié des essais chacune sous 7 minutes), verdict unique dans `navigateur` | `src/gestion/` change |
| `perimetre` | Rien : il calcule les fonctions à redéployer et les écrit en commentaire de la PR | Toujours |

| Ce que la CI ne vérifie pas | Ce qui le couvre |
|---|---|
| La vraie base : connexion, règles par ligne lues par l'écran, temps réel, fichiers (la démo n'a pas de serveur) | Gestion-Test (`exploitation.md`) |
| Les fonctions edge en marche : elles sont lues, jamais lancées | Gestion-Test, puis un appel après déploiement |
| Les réponses de Claude, Telnyx et Google, les notifications sur téléphone | Essai à la main, bancs `scripts/eval-agent` et `scripts/eval-assistant` |
| Que les migrations et les fonctions sont bien parties en production | `deployer-gestion.sh --essai`, liste de mise en ligne de la PR |
| Safari et iPhone, l'application installée et le service worker, les PDF imprimés, l'aspect (aucune capture comparée) | Simulateur ou téléphone, à l'œil |
| Les erreurs de types d'avant le 02.12.2026, listées une par une dans `tests/deno/plafonds.json` | Aucune ne s'ajoute, même en échange d'une autre. Une nouvelle erreur au message identique dans le même fichier, si l'ancienne est corrigée au même moment, passerait |
| Dans les modules `.js` sans annotations : un champ absent de la forme que TypeScript devine, un argument de trop à un paramètre `= () => x` ou `= null` | Les tests de `npm test`. Le reste (opérations, types d'arguments, noms, imports) est vérifié |
| Une version de `supabase-js` sortie depuis `deno.lock` : le déploiement prend la dernière 2.x, la CI la version figée | `node tests/deno/verifier.mjs --verrou`, puis relire |

Rien ne fait taire ces contrôles : `@ts-nocheck`, `@ts-ignore`, un `deno-lint-ignore` autre que `no-explicit-any`, un `deno.json` à côté d'une fonction, une fonction sans `index.ts` et un essai navigateur sauté font échouer la CI.

Les traductions sont gardées d'abord par `gestion-i18n*.test.js`, qui lisent tout le code. Le job `navigateur` rougit aussi sur un texte français sans traduction affiché dans un écran anglais qu'il ouvre.

## Rendre ces contrôles obligatoires

Tant que `master` n'a pas de règle de branche, tout ceci est **consultatif** : un job rouge n'empêche pas de fusionner, la personne qui fusionne lit les jobs. Réglage à la main de Jérémy (dépôt, Settings, Rules), avec exactement ces quatre vérifications :

- `test`
- `Périmètre et fonctions à redéployer`
- `Fonctions edge (Deno)`
- `Essais navigateur (démo)`

Les deux dernières, sautées quand la PR ne touche pas leur dossier, comptent alors comme réussies. Ne pas y mettre `organisation` ni `Commentaire des fonctions à redéployer` : la première ne tourne pas sur toutes les PR et bloquerait les autres. Décocher aussi l'approbation de PR par les workflows.

En échec, chaque part du job navigateur joint ses traces et captures sept jours (`traces-navigateur-1`, `traces-navigateur-2`, `npx playwright show-trace trace.zip`). Les marches à suivre sont en tête de `tests/deno/verifier.mjs`, `tests/navigateur/playwright.config.mjs` et `scripts/fonctions-a-redeployer.mjs`. Une entrée de menu retirée exprès se déclare dans `RETIREES` de `tests/navigateur/reprise.spec.mjs`.

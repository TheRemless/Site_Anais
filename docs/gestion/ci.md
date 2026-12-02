# Ce que la CI vérifie et ce qu'elle ne vérifie pas

La CI (`.github/workflows/ci.yml`) tourne sur chaque PR et sur master après chaque fusion. Une CI verte n'est pas une preuve que l'outil marche en production.

| Job | Ce qu'il vérifie | Quand |
|---|---|---|
| `test` | Cliquet des plafonds contre la base, build du site, `npm test` (calculs et données, sans écran), contrôles SQL sur un Postgres en mémoire | Toujours |
| `fonctions` | Les fonctions edge avec Deno 2.1.4, la version du runtime Supabase : syntaxe, imports, noms inconnus, types sous plafond, lint réduit aux vrais défauts | `supabase/` change |
| `navigateur` | La démo dans Chromium : menus par utilisateur et entreprise, adresses, dix parcours en deux largeurs et deux langues, reprise d'une démo de la version en ligne | `src/gestion/` change |
| `perimetre` | Rien : il calcule les fonctions à redéployer et les écrit en commentaire de la PR | Toujours |

| Ce que la CI ne vérifie pas | Ce qui le couvre |
|---|---|
| La vraie base : connexion, règles par ligne lues par l'écran, temps réel, fichiers (la démo n'a pas de serveur) | Gestion-Test (`exploitation.md`) |
| Les fonctions edge en marche : elles sont lues, jamais lancées | Gestion-Test, puis un appel après déploiement |
| Les réponses de Claude, Telnyx et Google, les notifications sur téléphone | Essai à la main, bancs `scripts/eval-agent` et `scripts/eval-assistant` |
| Que les migrations et les fonctions sont bien parties en production | `deployer-gestion.sh --essai`, liste de mise en ligne de la PR |
| Safari et iPhone, l'application installée et le service worker, les PDF imprimés, l'aspect (aucune capture comparée) | Simulateur ou téléphone, à l'œil |
| Les erreurs de types d'avant le 02.12.2026 (176, `tests/deno/plafonds.json`) et les types à l'intérieur des modules `.js` | Le cliquet les empêche seulement d'augmenter |
| Une version de `supabase-js` sortie depuis `deno.lock` : le déploiement prend la dernière 2.x, la CI la version figée | `node tests/deno/verifier.mjs --verrou`, puis relire |

En échec, le job `navigateur` joint ses traces et captures sept jours (`npx playwright show-trace trace.zip`). Les marches à suivre sont en tête de `tests/deno/verifier.mjs`, `tests/navigateur/playwright.config.mjs` et `scripts/fonctions-a-redeployer.mjs`. Une entrée de menu retirée exprès se déclare dans `RETIREES` de `tests/navigateur/reprise.spec.mjs`.
